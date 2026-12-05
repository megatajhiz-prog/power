"""HRSG / waste-heat recovery (HR) module - SRS section 7.

Works on the mean of a validated steady-state window. Indicators:
  * heat given up by the gas (ideal-gas EXHAUST model) and heat absorbed by water/steam (IAPWS-IF97)
  * heat-balance ratio steam/gas: the instrument check (a ratio far from ~0.97-1.0 means a bad meter)
  * heat-recovery ratio and stack loss, evaporator pinch, economizer approach, acid-dew-point margin
  * extra recovery potential if the stack gas were cooled to max(reference stack, dew point + margin)
  * gas-to-power conversion efficiency when the net electrical output is measured

Assumptions are listed in HR_ASSUMPTIONS and returned with every result. The default gas is a generic lean
natural-gas exhaust; pass `ref.gas` for another composition. No economic or power-conversion value is built in:
`steam_cycle_eta` (incremental conversion of extra heat to power) must be supplied to get a power estimate.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

import pandas as pd

from ..core import steam as W
from ..core import thermo
from ..core.uncertainty import propagate
from ..variables import variable_map
from .common import Prices

HR_ASSUMPTIONS = [
    "feedwater enthalpy evaluated at 1.15 x steam pressure (liquid enthalpy depends weakly on pressure)",
    "gas enthalpy from a generic ideal-gas exhaust composition (ref.gas); heat reference is the ambient temperature",
    "single pressure level; extra recovery potential ignores pinch limits of the added surface",
    "heat of the stack-gas moisture condensation is not credited",
]
REQUIRED = ["gas_flow_kg_s", "t_gas_in_c", "t_stack_c", "steam_flow_kg_s", "p_steam_kpa", "t_steam_c", "t_fw_c"]


@dataclass
class HRSGReference:
    pinch_design_c: float = 10.0
    approach_design_c: float = 5.0           # economizer approach (tsat - water outlet)
    t_stack_ref_c: Optional[float] = None    # achievable stack temperature (design / best verified)
    acid_margin_min_c: float = 10.0          # required margin above the acid dew point
    dp_gas_design_pa: Optional[float] = None
    steam_cycle_eta: Optional[float] = None  # incremental heat-to-power efficiency of the steam cycle (USER data)
    balance_ok_range: tuple = (0.93, 1.02)   # accepted steam/gas heat ratio
    t_amb_default_c: float = 25.0
    gas: thermo.Gas = field(default_factory=lambda: thermo.EXHAUST)


@dataclass
class HRSGResult:
    indices: Dict[str, float]
    gap: Dict[str, float]
    uncertainty: Dict[str, float]
    diagnoses: List[Dict]
    assumptions: List[str]
    n_samples: int


def _core(x: Dict[str, float], ref: HRSGReference) -> Dict[str, float]:
    ta = x.get("t_amb_c", ref.t_amb_default_c)
    m = x["gas_flow_kg_s"]
    g = ref.gas
    q_in = m * (g.h(x["t_gas_in_c"]) - g.h(ta))
    q_gas = m * (g.h(x["t_gas_in_c"]) - g.h(x["t_stack_c"]))
    h_s = W.h_pt(x["p_steam_kpa"], x["t_steam_c"])
    h_fw = W.h_pt(x["p_steam_kpa"] * 1.15, x["t_fw_c"])
    q_steam = x["steam_flow_kg_s"] * (h_s - h_fw)
    return {"q_gas_in_kw": q_in, "q_gas_kw": q_gas, "q_steam_kw": q_steam,
            "balance_ratio": q_steam / q_gas, "recovery_ratio": q_gas / q_in,
            "stack_loss_frac": 1.0 - q_gas / q_in}


def analyze(df: pd.DataFrame, ref: Optional[HRSGReference] = None, prices: Optional[Prices] = None,
            hours_per_year: float = 8000.0, electricity_per_kwh: float = 0.0) -> HRSGResult:
    ref = ref or HRSGReference()
    missing = [c for c in REQUIRED if c not in df]
    if missing:
        raise KeyError(f"missing required columns: {missing}")
    d = df.dropna(subset=REQUIRED)
    if d.empty:
        raise ValueError("no usable samples")
    x = {k: float(v) for k, v in d.mean(numeric_only=True).items()}
    ta = x.get("t_amb_c", ref.t_amb_default_c)
    idx = _core(x, ref)
    tsat = W.tsat_c(x["p_steam_kpa"])
    idx["t_sat_c"] = tsat
    idx["superheat_c"] = x["t_steam_c"] - tsat
    if "t_evap_gas_out_c" in x:
        idx["pinch_c"] = x["t_evap_gas_out_c"] - tsat
    if "t_eco_water_out_c" in x:
        idx["eco_approach_c"] = tsat - x["t_eco_water_out_c"]
    if "dewpoint_acid_c" in x:
        idx["acid_margin_c"] = x["t_stack_c"] - x["dewpoint_acid_c"]
    if "p_el_kw" in x and x["p_el_kw"] > 0:
        idx["gas_to_power_eff"] = x["p_el_kw"] / idx["q_gas_kw"]
    if "water_makeup_m3_h" in x and "p_el_kw" in x and x["p_el_kw"] > 0:
        idx["makeup_m3_mwh"] = x["water_makeup_m3_h"] / (x["p_el_kw"] / 1000.0)

    # ---- uncertainty of the balance ratio (k=2) ------------------------
    vm = variable_map("HR")
    sig = {k: vm[k].sigma for k in x if k in vm and vm[k].sigma is not None}
    u, contrib = propagate(lambda **kw: _core({**x, **kw}, ref)["balance_ratio"], x, sig)
    unc = {"balance_ratio_u95": 2 * u}

    # ---- extra recovery potential -------------------------------------
    t_floor = ref.t_stack_ref_c if ref.t_stack_ref_c is not None else x["t_stack_c"]
    notes: List[str] = []
    if "dewpoint_acid_c" in x:
        t_floor = max(t_floor, x["dewpoint_acid_c"] + ref.acid_margin_min_c)
    else:
        notes.append("no acid dew point supplied: potential is limited by the reference stack temperature only")
    dt = max(x["t_stack_c"] - t_floor, 0.0)
    q_extra = x["gas_flow_kg_s"] * (ref.gas.h(x["t_stack_c"]) - ref.gas.h(t_floor)) if dt > 0 else 0.0
    gap = {"t_stack_floor_c": t_floor, "q_extra_kw": q_extra}
    if ref.steam_cycle_eta is not None:
        p_extra = q_extra * ref.steam_cycle_eta
        gap.update({"p_extra_kw": p_extra, "e_extra_mwh_yr": p_extra * hours_per_year / 1000.0,
                    "value_extra_yr": p_extra * hours_per_year * electricity_per_kwh})
    else:
        notes.append("steam_cycle_eta not supplied: heat potential only, no power or money estimate")

    diag = _diagnose(x, idx, gap, unc, ref)
    return HRSGResult(idx, gap, unc, diag, HR_ASSUMPTIONS + notes, len(d))


def _diagnose(x, idx, gap, unc, ref: HRSGReference) -> List[Dict]:
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    lo, hi = ref.balance_ok_range
    if not (lo <= idx["balance_ratio"] <= hi):
        add("HR-B01", "Gas-side and steam-side heat do not balance",
            f"steam/gas heat ratio {idx['balance_ratio']:.2f} (accepted {lo:.2f}-{hi:.2f}, u95 +-{unc['balance_ratio_u95']:.2f})",
            ["check gas flow estimate and steam/feedwater flow meters", "check stack and inlet gas temperature sensors",
             "check blowdown and desuperheater spray (not modelled)"], controllable=False)
    if gap["q_extra_kw"] > 0.02 * idx["q_gas_kw"] and (x["t_stack_c"] - gap["t_stack_floor_c"]) > 10.0:
        ev = f"stack {x['t_stack_c']:.0f} degC vs achievable {gap['t_stack_floor_c']:.0f} degC: {gap['q_extra_kw']:.0f} kW heat unrecovered"
        if "p_extra_kw" in gap:
            ev += f" (~{gap['p_extra_kw']:.0f} kW electric)"
        add("HR-S01", "Stack temperature above the achievable value", ev,
            ["clean gas-side surfaces (water wash / soot blowing)", "add low-pressure economizer or condensate preheater",
             "check feedwater inlet temperature and bypasses"])
    if "pinch_c" in idx and idx["pinch_c"] > ref.pinch_design_c + 5.0:
        add("HR-P01", "Evaporator pinch point too large",
            f"pinch {idx['pinch_c']:.1f} K vs design {ref.pinch_design_c:.1f} K",
            ["inspect gas-side fouling of the evaporator", "check gas bypass/damper leakage", "check steam pressure set-point"])
    if "eco_approach_c" in idx and idx["eco_approach_c"] < 0.0:
        add("HR-E01", "Economizer outlet above saturation (steaming)", f"approach {idx['eco_approach_c']:.1f} K",
            ["check feedwater flow control", "risk of water hammer: reduce firing or raise feedwater flow"])
    if "acid_margin_c" in idx and idx["acid_margin_c"] < ref.acid_margin_min_c:
        add("HR-A01", "Stack temperature close to the acid dew point",
            f"margin {idx['acid_margin_c']:.1f} K vs minimum {ref.acid_margin_min_c:.1f} K",
            ["raise feedwater/condensate inlet temperature", "use corrosion-resistant cold-end material"], controllable=False)
    if ref.dp_gas_design_pa and "dp_gas_pa" in x and x["dp_gas_pa"] > 1.2 * ref.dp_gas_design_pa:
        add("HR-D01", "High gas-side pressure drop",
            f"{x['dp_gas_pa']:.0f} Pa vs design {ref.dp_gas_design_pa:.0f} Pa (adds exhaust back-pressure to the gas turbine)",
            ["inspect for fouling or blocked tube rows", "check damper and duct burner screens"])
    return out

"""Expansion turbines: gas/air expander (GE) and steam expander / back-pressure turbine (SE) - SRS sections 9-10.

Works on the mean of a validated steady-state window. Indicators:
  * isentropic efficiency from the measured inlet/outlet state (ideal gas for GE, IAPWS-IF97 for SE)
  * power balance: shaft power / (flow x enthalpy drop) = mechanical-generator efficiency (instrument check)
  * overall efficiency shaft power / (flow x isentropic enthalpy drop)
  * power gap against the user-supplied reference isentropic efficiency, costed with electricity price
  * GE: outlet-temperature margin above the hydrate (or freezing) temperature
  * SE: outlet wetness, pressure-reducing-valve (PRV) bypass flow that could make power instead, make-up/blowdown
  * uncertainty of the isentropic efficiency (Taylor propagation)

No reference efficiency is built in: `eta_is_ref` (design or best verified value) must be supplied, because it depends on the
machine. Generic values are only used for thresholds (labelled in the assumptions).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import pandas as pd

from ..core import steam as W
from ..core import thermo
from ..core.uncertainty import propagate
from ..variables import variable_map
from .common import Prices

GE_ASSUMPTIONS = [
    "ideal-gas model: ref.gas (default dry air) unless gas_cp_kj_kg_k and gas_gamma are measured/supplied (constant-property model)",
    "isentropic efficiency uses measured inlet and outlet temperature; shaft power is checked, not used, for it",
    "heat loss from the casing is neglected",
]
SE_ASSUMPTIONS = [
    "steam properties from IAPWS-IF97 (regions 1, 2, saturation)",
    "if the outlet is wet or t_out is missing, outlet enthalpy comes from shaft power / eta_mech (mechanical + generator efficiency)",
    "heat loss from the casing is neglected",
]


@dataclass
class ExpanderReference:
    eta_is_ref: float                         # design / best verified isentropic efficiency (USER data)
    eta_mech: float = 0.97                    # mechanical x generator efficiency (used when the outlet state is not usable)
    mech_range: tuple = (0.90, 1.0)           # accepted shaft/enthalpy-drop ratio
    gas: thermo.Gas = field(default_factory=lambda: thermo.AIR)
    hydrate_margin_min_c: float = 5.0         # generic: required outlet margin above hydrate/freezing temperature
    x_min: float = 0.88                       # generic: minimum outlet steam quality (blade erosion)
    eta_tol: float = 0.02                     # efficiency shortfall that is reported (in addition to the uncertainty)


@dataclass
class ExpanderResult:
    kind: str
    indices: Dict[str, float]
    gap: Dict[str, float]
    uncertainty: Dict[str, float]
    diagnoses: List[Dict]
    assumptions: List[str]
    n_samples: int


# ---- GE --------------------------------------------------------------------
GE_REQUIRED = ["flow_kg_s", "p_in_kpa", "t_in_c", "p_out_kpa", "t_out_c", "p_shaft_kw"]
SE_REQUIRED = ["steam_flow_kg_s", "p_in_kpa", "t_in_c", "p_out_kpa", "p_shaft_kw"]


def _ge_core(x: Dict[str, float], ref: ExpanderReference) -> Dict[str, float]:
    pr = x["p_in_kpa"] / x["p_out_kpa"]
    if pr <= 1.0:
        raise ValueError("expander inlet pressure must exceed outlet pressure")
    if "gas_cp_kj_kg_k" in x and "gas_gamma" in x:
        cp, g = x["gas_cp_kj_kg_k"], x["gas_gamma"]
        t1 = x["t_in_c"] + 273.15
        dh = cp * (x["t_in_c"] - x["t_out_c"])
        dhs = cp * (t1 - t1 * pr ** (-(g - 1.0) / g))
    else:
        gas = ref.gas
        t2s = gas.t_isentropic(x["t_in_c"], 1.0 / pr)
        dh = gas.h(x["t_in_c"]) - gas.h(x["t_out_c"])
        dhs = gas.h(x["t_in_c"]) - gas.h(t2s)
    m = x["flow_kg_s"]
    return {"pressure_ratio": pr, "eta_is": dh / dhs, "dh_kj_kg": dh, "dh_s_kj_kg": dhs,
            "p_thermo_kw": m * dh, "mech_eff": x["p_shaft_kw"] / (m * dh), "eta_overall": x["p_shaft_kw"] / (m * dhs)}


def _se_core(x: Dict[str, float], ref: ExpanderReference) -> Dict[str, float]:
    m = x["steam_flow_kg_s"]
    h_in = W.h_pt(x["p_in_kpa"], x["t_in_c"])
    h_s, x_s = W.isentropic_h(x["p_in_kpa"], x["t_in_c"], x["p_out_kpa"])
    dhs = h_in - h_s
    tsat = W.tsat_c(x["p_out_kpa"])
    if "t_out_c" in x and x["t_out_c"] > tsat + 0.5:
        h_out = W.h_pt(x["p_out_kpa"], x["t_out_c"])
        route = 1.0
    else:
        h_out = h_in - x["p_shaft_kw"] / (m * ref.eta_mech)
        route = 0.0
    dh = h_in - h_out
    quality = 1.0 if route == 1.0 else W.quality_from_hp(x["p_out_kpa"], h_out)
    out = {"pressure_ratio": x["p_in_kpa"] / x["p_out_kpa"], "eta_is": dh / dhs, "dh_kj_kg": dh, "dh_s_kj_kg": dhs,
           "p_thermo_kw": m * dh, "eta_overall": x["p_shaft_kw"] / (m * dhs), "outlet_quality": min(quality, 1.0),
           "outlet_from_temperature": route, "t_sat_out_c": tsat}
    out["mech_eff"] = x["p_shaft_kw"] / (m * dh)
    return out


def _prep(df: pd.DataFrame, required: List[str]) -> Dict[str, float]:
    missing = [c for c in required if c not in df]
    if missing:
        raise KeyError(f"missing required columns: {missing}")
    d = df.dropna(subset=required)
    if d.empty:
        raise ValueError("no usable samples")
    x = {k: float(v) for k, v in d.mean(numeric_only=True).items() if not math.isnan(float(v))}
    x["_n"] = float(len(d))
    return x


def _finish(kind, x, core, ref, prices, flow_key, uc, extra_idx, assumptions, diag_fn):
    n = int(x.pop("_n"))
    idx = dict(core)
    idx.update(extra_idx)
    vm = variable_map(kind)
    sig = {k: vm[k].sigma for k in x if k in vm and vm[k].sigma is not None}
    u, _ = propagate(lambda **kw: uc({**x, **kw})["eta_is"], x, sig)
    unc = {"eta_is_u95": 2 * u}
    short = ref.eta_is_ref - idx["eta_is"]
    mech = min(max(idx["mech_eff"], 0.0), 1.0)
    p_gap = max(short, 0.0) * x[flow_key] * idx["dh_s_kj_kg"] * mech
    gap = {"eta_is_ref": ref.eta_is_ref, "eta_is_shortfall": short, "p_gap_kw": p_gap,
           "e_gap_mwh_yr": p_gap * prices.annual_hours / 1000.0,
           "value_gap_yr": p_gap * prices.annual_hours * prices.electricity_per_kwh}
    diag = diag_fn(x, idx, gap, unc, ref)
    return ExpanderResult(kind, idx, gap, unc, diag, assumptions, n)


def _common_diag(add, idx, gap, unc, ref):
    thr = max(ref.eta_tol, unc["eta_is_u95"])
    if gap["eta_is_shortfall"] > thr:
        add("EX-E01", "Isentropic efficiency below the reference",
            f"eta_is {idx['eta_is']:.3f} vs reference {gap['eta_is_ref']:.3f} (u95 +-{unc['eta_is_u95']:.3f}); "
            f"~{gap['p_gap_kw']:.0f} kW lost",
            ["inspect blades/nozzles for fouling, erosion or deposits", "check internal seal clearances and leakage",
             "check inlet filter/strainer pressure drop", "verify inlet/outlet temperature and pressure sensors"])
    lo, hi = ref.mech_range
    if idx.get("outlet_from_temperature", 1.0) == 1.0:   # otherwise the ratio is an input, not a check
        if not (lo <= idx["mech_eff"] <= hi):
            add("EX-B01", "Shaft power and enthalpy drop do not agree",
                f"shaft/(flow x dh) = {idx['mech_eff']:.3f} (accepted {lo:.2f}-{hi:.2f})",
                ["check flow meter and shaft/generator power measurement", "check outlet temperature sensor (insertion, radiation)"],
                False)


def analyze_ge(df: pd.DataFrame, ref: ExpanderReference, prices: Optional[Prices] = None) -> ExpanderResult:
    prices = prices or Prices()
    x = _prep(df, GE_REQUIRED)
    core = _ge_core(x, ref)
    extra: Dict[str, float] = {}
    if "hydrate_temp_c" in x:
        extra["hydrate_margin_c"] = x["t_out_c"] - x["hydrate_temp_c"]

    def diag(xx, idx, gap, unc, r):
        out: List[Dict] = []

        def add(code, cause, ev, actions, controllable=True):
            out.append({"code": code, "cause": cause, "evidence": ev, "actions": actions, "controllable": controllable})
        _common_diag(add, idx, gap, unc, r)
        if "hydrate_margin_c" in idx and idx["hydrate_margin_c"] < r.hydrate_margin_min_c:
            add("EX-H01", "Outlet temperature too close to the hydrate/freezing temperature",
                f"margin {idx['hydrate_margin_c']:.1f} K vs minimum {r.hydrate_margin_min_c:.1f} K",
                ["raise inlet temperature (pre-heater)", "reduce pressure ratio or add heat before the expander",
                 "check gas dehydration / methanol or glycol injection"], False)
        return out

    return _finish("GE", x, core, ref, prices, "flow_kg_s", lambda z: _ge_core(z, ref), extra, GE_ASSUMPTIONS, diag)


def analyze_se(df: pd.DataFrame, ref: ExpanderReference, prices: Optional[Prices] = None) -> ExpanderResult:
    prices = prices or Prices()
    x = _prep(df, SE_REQUIRED)
    core = _se_core(x, ref)
    extra: Dict[str, float] = {}
    if x.get("water_makeup_m3_h") is not None:
        extra["makeup_pct_of_steam"] = x["water_makeup_m3_h"] * 1000.0 / 3600.0 / x["steam_flow_kg_s"] * 100.0
    if x.get("prv_flow_kg_s", 0.0) > 0:
        # steam throttled across the PRV instead of expanding in the turbine
        extra["prv_power_potential_kw"] = x["prv_flow_kg_s"] * core["dh_s_kj_kg"] * ref.eta_is_ref * ref.eta_mech
        extra["prv_flow_frac"] = x["prv_flow_kg_s"] / (x["steam_flow_kg_s"] + x["prv_flow_kg_s"])

    def diag(xx, idx, gap, unc, r):
        out: List[Dict] = []

        def add(code, cause, ev, actions, controllable=True):
            out.append({"code": code, "cause": cause, "evidence": ev, "actions": actions, "controllable": controllable})
        _common_diag(add, idx, gap, unc, r)
        if idx["outlet_quality"] < r.x_min:
            add("EX-M01", "Wet exhaust steam: blade erosion risk",
                f"outlet quality {idx['outlet_quality']:.3f} vs minimum {r.x_min:.2f}",
                ["raise inlet superheat or inlet temperature", "check moisture separators and drains", "check wet-steam carry-over from the boiler"])
        if idx.get("prv_flow_frac", 0.0) > 0.02:
            add("EX-P01", "Steam bypasses the turbine through the PRV",
                f"{xx['prv_flow_kg_s']:.2f} kg/s ({idx['prv_flow_frac']*100:.0f} % of total); ~{idx['prv_power_potential_kw']:.0f} kW could be generated",
                ["raise turbine swallowing capacity or add a parallel unit", "adjust the header pressure control so the turbine takes the load first"])
        return out

    return _finish("SE", x, core, ref, prices, "steam_flow_kg_s", lambda z: _se_core(z, ref), extra, SE_ASSUMPTIONS, diag)

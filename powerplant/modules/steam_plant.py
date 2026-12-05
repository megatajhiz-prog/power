"""Steam power plant (ST) performance module - SRS section 5.

Works on the mean of a validated steady-state window. Steam/water properties come from
`core.steam` (IAPWS-IF97, verified). Indicators:
  * boiler efficiency: direct (heat to steam / fuel) and indirect (losses), with their disagreement
  * HP-section isentropic efficiency, turbine-cycle heat rate (TCHR), net unit heat rate and efficiency
  * condenser: saturation temperature, TTD, approach, expected back-pressure at the ACTUAL cooling-water
    temperature, and the power/heat-rate cost of the deviation
  * heat-rate deviation table: environmental / condenser / excess air / stack temperature / unexplained
  * 95 % uncertainty of boiler efficiency and net heat rate (Taylor propagation of sensor sigma)

Assumptions made explicit in `ST_ASSUMPTIONS` and returned with every result. Indirect boiler method and the
F-factor flow are implemented for natural gas only. Not yet covered: feed-water-heater TTD/DCA, reheat spray,
main-steam temperature deviation, part-load sliding-pressure effects.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from ..core import steam as W
from ..core import thermo
from ..core.uncertainty import propagate
from ..variables import variable_map
from .common import PartLoadCurve, Prices
from .emissions import stack_flow_from_fuel

ST_ASSUMPTIONS = [
    "reheat flow = reheat_flow_frac x main steam flow (extractions before cold reheat)",
    "feedwater enthalpy evaluated at 1.15 x main-steam pressure (liquid enthalpy depends weakly on pressure)",
    "LP internal efficiency and LP flow fraction are estimates (eta_lp_est, lp_flow_frac)",
    "dry flue-gas composition estimated from O2 (natural gas); H2O formed = 44.9 kg per GJ (LHV)",
    "blowdown heat loss neglected in the direct method",
]

REQUIRED = ["p_el_kw", "p_aux_kw", "steam_flow_kg_s", "p_ms_kpa", "t_ms_c", "t_fw_c", "p_cond_kpa",
            "t_cw_in_c", "t_cw_out_c", "fuel_flow_kg_s", "fuel_lhv_kj_kg", "t_flue_c", "o2_flue_pct"]
REHEAT = ["p_rh_in_kpa", "t_rh_in_c", "p_rh_out_kpa", "t_rh_out_c"]


@dataclass
class STReference:
    rated_net_power_kw: float
    design_hr_net_kj_kwh: float
    design_boiler_eff: float                    # LHV basis, 0-1
    # condenser design point
    t_cw_in_design_c: float = 20.0
    cw_rise_design_c: float = 10.0
    ttd_design_c: float = 3.0
    # boiler reference operating point
    o2_ref_pct: float = 3.0
    t_flue_ref_c: float = 130.0
    radiation_loss_frac: float = 0.004
    # steam-path references (optional)
    eta_hp_ref: Optional[float] = None
    aux_frac_ref: Optional[float] = None        # design auxiliary power / gross power
    design_steam_flow_kg_s: Optional[float] = None   # condenser heat load scales with steam flow (preferred over power)
    # assumptions (see ST_ASSUMPTIONS)
    reheat_flow_frac: float = 0.85
    lp_flow_frac: float = 0.70
    eta_lp_est: float = 0.85
    fuel: str = "natural_gas"
    part_load: PartLoadCurve = field(default_factory=lambda: PartLoadCurve(
        np.array([0.5, 0.6, 0.7, 0.8, 0.9, 1.0]), np.array([1.13, 1.09, 1.055, 1.03, 1.012, 1.0])))


@dataclass
class STResult:
    indices: Dict[str, float]
    gap: Dict[str, float]
    uncertainty: Dict[str, float]
    contributions: Dict[str, Dict[str, float]]
    diagnoses: List[Dict]
    assumptions: List[str]
    n_samples: int


# ------------------------------------------------------------------ boiler
def _flue_composition(o2_pct: float) -> thermo.Gas:
    x_o2 = o2_pct / 100.0
    x_co2 = 0.117 * (1.0 - o2_pct / 20.9)
    return thermo.Gas({"CO2": x_co2, "O2": x_o2, "N2": 1.0 - x_co2 - x_o2})


def boiler_losses_indirect(x: Dict[str, float], ref: STReference, o2_pct: Optional[float] = None,
                           t_flue_c: Optional[float] = None) -> Dict[str, float]:
    """Loss fractions (of LHV fuel input) by the indirect method; o2/t_flue can be overridden for what-if."""
    o2 = x["o2_flue_pct"] if o2_pct is None else o2_pct
    tf = x["t_flue_c"] if t_flue_c is None else t_flue_c
    ta = x.get("t_air_in_c", x.get("t_amb_c", 25.0))
    q_fuel = x["fuel_flow_kg_s"] * x["fuel_lhv_kj_kg"]                       # kW
    v_dry = float(stack_flow_from_fuel(x["fuel_flow_kg_s"], x["fuel_lhv_kj_kg"], o2, ref.fuel))   # Nm3/h
    gas = _flue_composition(o2)
    m_dg = v_dry / 22.414 * gas.molar_mass / 3600.0                          # kg/s
    l_dg = m_dg * (gas.h(tf) - gas.h(ta)) / q_fuel
    m_h2o = q_fuel / 1e6 * 44.9                                              # kg/s
    l_h2o = m_h2o * 1.9 * (tf - 25.0) / q_fuel
    l_co = (x.get("co_flue_ppm", 0.0) * 1e-6 * v_dry / 22.414 * 283_000.0 / 3600.0) / q_fuel
    return {"dry_gas": l_dg, "moisture": l_h2o, "co": l_co, "radiation": ref.radiation_loss_frac,
            "total": l_dg + l_h2o + l_co + ref.radiation_loss_frac}


# ------------------------------------------------------------------- core
def _core(x: Dict[str, float], ref: STReference) -> Dict[str, float]:
    m_s, m_f, lhv = x["steam_flow_kg_s"], x["fuel_flow_kg_s"], x["fuel_lhv_kj_kg"]
    p_ms, t_ms = x["p_ms_kpa"], x["t_ms_c"]
    h_ms = W.h_pt(p_ms, t_ms)
    h_fw = W.h_pt(p_ms * 1.15, x["t_fw_c"])
    q_main = m_s * (h_ms - h_fw)
    out: Dict[str, float] = {"h_ms": h_ms, "h_fw": h_fw}
    has_rh = all(k in x and x[k] == x[k] for k in REHEAT)
    m_rh = ref.reheat_flow_frac * m_s if has_rh else 0.0
    q_rh = 0.0
    if has_rh:
        h_crh = W.h_pt(x["p_rh_in_kpa"], x["t_rh_in_c"])
        h_hrh = W.h_pt(x["p_rh_out_kpa"], x["t_rh_out_c"])
        q_rh = m_rh * (h_hrh - h_crh)
        h_s, _ = W.isentropic_h(p_ms, t_ms, x["p_rh_in_kpa"])
        out["eta_hp"] = (h_ms - h_crh) / (h_ms - h_s)
    q_cycle = q_main + q_rh
    q_fuel = m_f * lhv
    p_gross, p_net = x["p_el_kw"], x["p_el_kw"] - x["p_aux_kw"]
    out.update({
        "q_cycle_kw": q_cycle, "q_fuel_kw": q_fuel, "p_net_kw": p_net,
        "eta_b_direct": q_cycle / q_fuel,
        "tchr_kj_kwh": q_cycle / p_gross * 3600.0,
        "hr_net_kj_kwh": q_fuel / p_net * 3600.0,
        "eta_unit_net": p_net / q_fuel,
        "aux_frac": x["p_aux_kw"] / p_gross,
    })
    return out


def _condenser(x: Dict[str, float], ref: STReference, load: float) -> Dict[str, float]:
    t_sat = W.tsat_c(x["p_cond_kpa"])
    t_in, t_out = x["t_cw_in_c"], x["t_cw_out_c"]
    rise, ttd, appr = t_out - t_in, t_sat - t_out, t_sat - t_in
    rise_exp = ref.cw_rise_design_c * min(max(load, 0.3), 1.0)             # heat rejection ~ steam flow (or load), CW flow constant
    t_sat_exp = t_in + rise_exp + ref.ttd_design_c
    p_exp = W.psat_kpa(t_sat_exp)
    t_sat_des = ref.t_cw_in_design_c + ref.cw_rise_design_c + ref.ttd_design_c
    return {"t_sat_c": t_sat, "cw_rise_c": rise, "ttd_c": ttd, "approach_c": appr,
            "cw_rise_expected_c": rise_exp, "p_cond_expected_kpa": p_exp,
            "p_cond_design_kpa": W.psat_kpa(t_sat_des), "dp_cond_kpa": x["p_cond_kpa"] - p_exp}


def _lp_power_difference_kw(x: Dict[str, float], ref: STReference, p_hi: float, p_lo: float) -> float:
    """Extra LP-turbine output [kW] if back-pressure were p_lo instead of p_hi (p_lo < p_hi)."""
    if all(k in x and x[k] == x[k] for k in REHEAT):
        p_in, t_in, m = x["p_rh_out_kpa"], x["t_rh_out_c"], ref.reheat_flow_frac * x["steam_flow_kg_s"]
    else:
        p_in, t_in, m = x["p_ms_kpa"], x["t_ms_c"], x["steam_flow_kg_s"]
    h_hi, _ = W.isentropic_h(p_in, t_in, p_hi)
    h_lo, _ = W.isentropic_h(p_in, t_in, p_lo)
    return m * ref.lp_flow_frac * ref.eta_lp_est * (h_hi - h_lo)


# ---------------------------------------------------------------- analysis
def analyze(df: pd.DataFrame, ref: STReference, prices: Optional[Prices] = None) -> STResult:
    """df = validated steady-state samples (canonical units, see powerplant.variables 'ST')."""
    prices = prices or Prices()
    missing = [c for c in REQUIRED if c not in df]
    if missing:
        raise KeyError(f"missing required columns: {missing}")
    d = df.dropna(subset=REQUIRED)
    if d.empty:
        raise ValueError("no usable samples")
    x = {k: float(v) for k, v in d.mean(numeric_only=True).items()}
    idx = _core(x, ref)
    load = idx["p_net_kw"] / ref.rated_net_power_kw
    idx["load_frac"] = load
    cond_load = x["steam_flow_kg_s"] / ref.design_steam_flow_kg_s if ref.design_steam_flow_kg_s else load
    idx["steam_load_frac"] = cond_load
    cond = _condenser(x, ref, cond_load)
    idx.update(cond)

    # indirect boiler method (natural gas only)
    notes: List[str] = []
    try:
        loss = boiler_losses_indirect(x, ref)
        idx["eta_b_indirect"] = 1.0 - loss["total"]
        idx.update({f"loss_{k}": v for k, v in loss.items()})
        idx["eta_b_method_gap"] = idx["eta_b_direct"] - idx["eta_b_indirect"]
    except KeyError as e:
        notes.append(f"indirect boiler method unavailable: {e}")
        loss = None
    # specific water
    if "water_makeup_m3_h" in x:
        idx["makeup_m3_mwh"] = x["water_makeup_m3_h"] / (idx["p_net_kw"] / 1000.0)

    # ---- uncertainty (1-sigma -> k=2) ------------------------------------
    vm = variable_map("ST")
    sig = {k: vm[k].sigma for k in x if k in vm and vm[k].sigma is not None}
    unc, contrib = {}, {}
    for name in ("eta_b_direct", "hr_net_kj_kwh"):
        u, c = propagate(lambda **kw: _core({**x, **kw}, ref)[name], x, sig)
        unc[name + "_u95"] = 2 * u
        contrib[name] = {k: 2 * v for k, v in list(c.items())[:5]}

    # ---- heat-rate deviation analysis ------------------------------------
    hr = idx["hr_net_kj_kwh"]
    p_net = idx["p_net_kw"]
    # part-load reference follows the steam-flow load, not the power: a power loss caused by a defect
    # (e.g. high back-pressure) must not be forgiven as "part load"
    ref_hr = ref.design_hr_net_kj_kwh * float(ref.part_load(np.clip(cond_load, 0.5, 1.0)))

    def dhr_from_power_loss(loss_kw: float) -> float:
        return hr * loss_kw / (p_net + loss_kw) if loss_kw > 0 else 0.0

    # condenser: environmental part (cooling-water temperature vs design) and controllable part
    p_des, p_exp, p_act = cond["p_cond_design_kpa"], cond["p_cond_expected_kpa"], x["p_cond_kpa"]
    env_kw = _lp_power_difference_kw(x, ref, p_exp, p_des) if p_exp > p_des else 0.0
    ctl_kw = _lp_power_difference_kw(x, ref, p_act, p_exp) if p_act > p_exp else 0.0
    # split controllable part into cooling-water flow/loading (rise) and tube fouling / air in-leakage (TTD)
    d_rise = max(cond["cw_rise_c"] - cond["cw_rise_expected_c"], 0.0)
    d_ttd = max(cond["ttd_c"] - ref.ttd_design_c, 0.0)
    share_ttd = d_ttd / (d_ttd + d_rise) if (d_ttd + d_rise) > 0 else 0.0

    d_o2 = d_tf = 0.0
    if loss is not None:
        eta_act = idx["eta_b_indirect"]
        eta_o2 = 1.0 - boiler_losses_indirect(x, ref, o2_pct=min(ref.o2_ref_pct, x["o2_flue_pct"]))["total"]
        eta_tf = 1.0 - boiler_losses_indirect(x, ref, t_flue_c=min(ref.t_flue_ref_c, x["t_flue_c"]))["total"]
        d_o2, d_tf = hr * (1 - eta_act / eta_o2), hr * (1 - eta_act / eta_tf)

    items = {"condenser_environmental": dhr_from_power_loss(env_kw),
             "condenser_fouling_air": dhr_from_power_loss(ctl_kw) * share_ttd,
             "condenser_cw_flow_loading": dhr_from_power_loss(ctl_kw) * (1 - share_ttd),
             "boiler_excess_air": d_o2, "boiler_stack_temperature": d_tf}
    total = hr - ref_hr
    controllable = sum(v for k, v in items.items() if k != "condenser_environmental")
    gap = {"hr_ref_kj_kwh": ref_hr, "hr_gap_total_kj_kwh": total,
           **{f"dhr_{k}_kj_kwh": v for k, v in items.items()},
           "dhr_unexplained_kj_kwh": total - sum(items.values()),
           "hr_controllable_kj_kwh": controllable,
           "condenser_power_loss_kw": ctl_kw, "condenser_env_power_loss_kw": env_kw}
    e_year_kwh = p_net * prices.annual_hours
    gap["fuel_controllable_gj_yr"] = max(controllable, 0.0) * e_year_kwh / 1e6
    gap["fuel_controllable_cost_yr"] = gap["fuel_controllable_gj_yr"] * prices.fuel_per_gj
    gap["co2_controllable_t_yr"] = gap["fuel_controllable_gj_yr"] * prices.co2_kg_per_gj / 1000.0

    diag = _diagnose(x, idx, gap, unc, ref, loss)
    res = STResult(idx, gap, unc, contrib, diag, ST_ASSUMPTIONS + notes, len(d))
    return res


# ---------------------------------------------------------------- diagnosis
def _diagnose(x, idx, gap, unc, ref: STReference, loss) -> List[Dict]:
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    if idx["dp_cond_kpa"] > 0.5:
        if idx["ttd_c"] > ref.ttd_design_c + 2.0:
            add("ST-K01", "Condenser tube fouling or air in-leakage",
                f"TTD {idx['ttd_c']:.1f} K vs design {ref.ttd_design_c:.1f} K; back-pressure +{idx['dp_cond_kpa']:.2f} kPa above expected "
                f"(costs {gap['condenser_power_loss_kw']:.0f} kW)",
                ["air-leak test (helium/foam) and vacuum-pump check", "tube cleaning (ball or mechanical)", "check non-condensable extraction"])
        if idx["cw_rise_c"] > idx["cw_rise_expected_c"] + 2.0:
            add("ST-K02", "Cooling-water flow too low for the heat load",
                f"CW rise {idx['cw_rise_c']:.1f} K vs {idx['cw_rise_expected_c']:.1f} K expected",
                ["check CW pump operation and discharge valve", "clean water boxes / strainers", "check tower fill and fan"])
    if loss is not None:
        if x["o2_flue_pct"] > ref.o2_ref_pct + 1.0:
            add("ST-B01", "Excess air too high", f"O2 {x['o2_flue_pct']:.1f} % vs reference {ref.o2_ref_pct:.1f} %; costs {gap['dhr_boiler_excess_air_kj_kwh']:.0f} kJ/kWh",
                ["optimise O2 trim", "check air-heater and casing in-leakage"])
        if x["t_flue_c"] > ref.t_flue_ref_c + 15.0:
            add("ST-B02", "High stack temperature", f"{x['t_flue_c']:.0f} degC vs reference {ref.t_flue_ref_c:.0f} degC; costs {gap['dhr_boiler_stack_temperature_kj_kwh']:.0f} kJ/kWh",
                ["soot blowing / water washing of heat-transfer surfaces", "air-preheater inspection", "economizer surface addition"])
        if abs(idx["eta_b_method_gap"]) > 0.02:
            add("ST-B03", "Direct and indirect boiler efficiency disagree",
                f"direct {idx['eta_b_direct']*100:.1f} % vs indirect {idx['eta_b_indirect']*100:.1f} %",
                ["check fuel flow and LHV measurement", "check steam/feedwater flow meters", "check O2 and temperature sensors"], controllable=False)
        if x.get("co_flue_ppm", 0) > 200:
            add("ST-B04", "High CO in flue gas", f"CO {x['co_flue_ppm']:.0f} ppm", ["check burners and air distribution"])
    if ref.eta_hp_ref and "eta_hp" in idx and ref.eta_hp_ref - idx["eta_hp"] > 0.02:
        add("ST-T01", "HP turbine section degradation", f"HP efficiency {idx['eta_hp']*100:.1f} % vs reference {ref.eta_hp_ref*100:.1f} %",
            ["inspect HP seals and blading at next outage", "check HP bypass and drain valves for leakage"])
    if ref.aux_frac_ref and idx["aux_frac"] > ref.aux_frac_ref * 1.1:
        add("ST-A01", "High auxiliary consumption", f"aux {idx['aux_frac']*100:.2f} % of gross vs {ref.aux_frac_ref*100:.2f} % reference",
            ["review fan/pump operating points and VFD use", "check recirculation lines"])
    if x.get("water_blowdown_m3_h", 0) > 0 and x.get("water_makeup_m3_h", 0) > 0 and x["water_blowdown_m3_h"] / x["water_makeup_m3_h"] > 0.1:
        add("ST-W01", "High boiler/cooling blowdown share of make-up", f"{x['water_blowdown_m3_h']/x['water_makeup_m3_h']*100:.0f} % of make-up",
            ["raise cycles of concentration with better make-up quality", "blowdown heat and water recovery"])
    if gap["dhr_unexplained_kj_kwh"] > unc["hr_net_kj_kwh_u95"] and gap["dhr_unexplained_kj_kwh"] > 0:
        add("ST-U01", "Unexplained heat-rate deviation", f"{gap['dhr_unexplained_kj_kwh']:.0f} kJ/kWh not attributed (> uncertainty {unc['hr_net_kj_kwh_u95']:.0f})",
            ["check feed-water heaters (TTD/DCA), reheat spray, turbine-cycle isolation, main-steam conditions (not yet modelled)"], controllable=False)
    return out

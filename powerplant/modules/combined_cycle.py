"""Combined-cycle (CC) plant module - SRS section 6.

Plant-level view: net efficiency and heat rate, the share of the steam (bottoming) cycle, and a heat-rate deviation
table that separates ambient effects (not blamed) from stack temperature, bottoming-cycle efficiency and the rest.

The CC catalogue has no gas flow, so the exhaust heat is obtained from an energy balance of the gas turbine:
    Q_exh = Q_fuel_gt - P_gt - gt_loss_frac * Q_fuel_gt          (gt_loss_frac is an assumption)
    m_exh = Q_exh / (h(T_exh) - h(T_amb))                           (ideal-gas EXHAUST model)
    Q_stack = m_exh * (h(T_stack) - h(T_amb));  Q_recovered = Q_exh + Q_duct_burner - Q_stack
    eta_bottoming = P_st / Q_recovered
`fuel_flow_kg_s` is the GT fuel only; the duct-burner fuel is a separate column. Correction curves and the part-load
curve are GENERIC placeholders (result carries `correction_source`); load OEM curves before using numbers for decisions.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from ..core import thermo
from ..core.uncertainty import propagate
from ..variables import variable_map
from .common import PartLoadCurve, Prices
from .gas_turbine import CorrectionCurves, ISO_P_KPA

CC_ASSUMPTIONS = [
    "exhaust heat from a gas-turbine energy balance (no exhaust flow measurement); gt_loss_frac of fuel energy is lost "
    "as generator, mechanical and casing loss",
    "T_exhaust is the GT exhaust temperature before any duct burner; duct-burner heat is added without loss",
    "stack mass flow equals the GT exhaust flow (duct-burner fuel mass neglected)",
    "ambient correction uses generic placeholder curves unless OEM curves are supplied",
    "condenser back-pressure deviation is reported but not costed (needs steam flow and LP data)",
]
REQUIRED = ["p_gt_kw", "p_st_kw", "p_aux_kw", "fuel_flow_kg_s", "fuel_lhv_kj_kg", "t_exhaust_c", "t_stack_c",
            "t_amb_c", "p_amb_kpa"]


def generic_cc_curves() -> CorrectionCurves:
    """Placeholder CC curves: ambient sensitivity of a CC is about 60 % of that of its gas turbine."""
    g = CorrectionCurves.generic()
    pf = 1.0 + 0.6 * (g.power_factor - 1.0)
    hf = 1.0 + 0.5 * (g.hr_factor - 1.0)
    return CorrectionCurves(g.t_amb_c, pf, hf, part_load_hr=(np.array([0.5, 0.6, 0.7, 0.8, 0.9, 1.0]),
                            np.array([1.12, 1.075, 1.045, 1.022, 1.008, 1.0])), source="generic")


@dataclass
class CCReference:
    rated_net_power_iso_kw: float
    design_hr_net_iso_kj_kwh: float
    eta_bottoming_ref: Optional[float] = None       # design / best verified steam-cycle efficiency (on recovered heat)
    t_stack_ref_c: Optional[float] = None
    p_cond_ref_kpa: Optional[float] = None
    gt_loss_frac: float = 0.02
    curves: CorrectionCurves = field(default_factory=generic_cc_curves)


@dataclass
class CCResult:
    indices: Dict[str, float]
    gap: Dict[str, float]
    uncertainty: Dict[str, float]
    diagnoses: List[Dict]
    assumptions: List[str]
    correction_source: str
    n_samples: int


def _core(x: Dict[str, float], ref: CCReference) -> Dict[str, float]:
    g = thermo.EXHAUST
    q_gt = x["fuel_flow_kg_s"] * x["fuel_lhv_kj_kg"]
    q_db = x.get("duct_burner_fuel_kg_s", 0.0) * x["fuel_lhv_kj_kg"]
    q_fuel = q_gt + q_db
    p_net = x["p_gt_kw"] + x["p_st_kw"] - x["p_aux_kw"]
    q_exh = q_gt - x["p_gt_kw"] - ref.gt_loss_frac * q_gt
    m_exh = q_exh / (g.h(x["t_exhaust_c"]) - g.h(x["t_amb_c"]))
    q_stack = m_exh * (g.h(x["t_stack_c"]) - g.h(x["t_amb_c"]))
    q_rec = q_exh + q_db - q_stack
    return {"q_fuel_kw": q_fuel, "q_gt_kw": q_gt, "q_db_kw": q_db, "p_net_kw": p_net,
            "eta_plant_net": p_net / q_fuel, "hr_net_kj_kwh": q_fuel / p_net * 3600.0,
            "eta_gt": x["p_gt_kw"] / q_gt, "st_share": x["p_st_kw"] / (x["p_gt_kw"] + x["p_st_kw"]),
            "q_exh_kw": q_exh, "m_exh_kg_s": m_exh, "q_stack_kw": q_stack, "q_recovered_kw": q_rec,
            "eta_bottoming": x["p_st_kw"] / q_rec, "stack_loss_frac": q_stack / q_fuel,
            "aux_frac": x["p_aux_kw"] / (x["p_gt_kw"] + x["p_st_kw"])}


def analyze(df: pd.DataFrame, ref: CCReference, prices: Optional[Prices] = None) -> CCResult:
    prices = prices or Prices()
    missing = [c for c in REQUIRED if c not in df]
    if missing:
        raise KeyError(f"missing required columns: {missing}")
    d = df.dropna(subset=REQUIRED)
    if d.empty:
        raise ValueError("no usable samples")
    x = {k: float(v) for k, v in d.mean(numeric_only=True).items()}
    idx = _core(x, ref)
    cur = ref.curves

    t, pa = x["t_amb_c"], x["p_amb_kpa"]
    f_p = float(cur.f_power_t(t)) * pa / ISO_P_KPA
    f_h = float(cur.f_hr_t(t))
    p_corr = idx["p_net_kw"] / f_p
    load = p_corr / ref.rated_net_power_iso_kw
    idx.update({"p_net_corr_amb_kw": p_corr, "load_frac": load, "hr_corr_amb_kj_kwh": idx["hr_net_kj_kwh"] / f_h})
    hr = idx["hr_net_kj_kwh"]
    p_net = idx["p_net_kw"]

    # ---- uncertainty (k=2) ------------------------------------------------
    vm = variable_map("CC")
    sig = {k: vm[k].sigma for k in x if k in vm and vm[k].sigma is not None}
    unc = {}
    for name in ("hr_net_kj_kwh", "eta_bottoming"):
        u, _ = propagate(lambda **kw: _core({**x, **kw}, ref)[name], x, sig)
        unc[name + "_u95"] = 2 * u

    # ---- heat-rate deviation table -----------------------------------------
    def dhr(dp_kw: float) -> float:
        return hr * dp_kw / (p_net + dp_kw) if dp_kw > 0 else 0.0

    g = thermo.EXHAUST
    eta_b_ref = ref.eta_bottoming_ref
    dp_stack = dp_bott = 0.0
    if ref.t_stack_ref_c is not None and x["t_stack_c"] > ref.t_stack_ref_c:
        q_ref_stack = idx["m_exh_kg_s"] * (g.h(ref.t_stack_ref_c) - g.h(t))
        dq = idx["q_stack_kw"] - q_ref_stack
        dp_stack = dq * (eta_b_ref or idx["eta_bottoming"])
        idx["q_stack_excess_kw"] = dq
    if eta_b_ref is not None and eta_b_ref > idx["eta_bottoming"]:
        dp_bott = (eta_b_ref - idx["eta_bottoming"]) * idx["q_recovered_kw"]

    # part-load reference follows the load the plant WOULD have without the controllable defects: a power loss
    # caused by a defect must not be forgiven as "part load"
    load_ref = (p_corr + (dp_stack + dp_bott) / f_p) / ref.rated_net_power_iso_kw
    part = float(cur.f_hr_load(np.clip(load_ref, 0.5, 1.0)))
    hr_ref = ref.design_hr_net_iso_kj_kwh * part * f_h             # reference at the same ambient and load
    hr_ref_iso = ref.design_hr_net_iso_kj_kwh * part
    total = hr - hr_ref
    items: Dict[str, float] = {"ambient_conditions_not_blamed": hr_ref - hr_ref_iso,
                               "stack_temperature": dhr(dp_stack),
                               "bottoming_cycle_efficiency": dhr(dp_bott)}
    controllable = items["stack_temperature"] + items["bottoming_cycle_efficiency"]
    gap = {"hr_ref_kj_kwh": hr_ref, "hr_gap_total_kj_kwh": total,
           **{f"dhr_{k}_kj_kwh": v for k, v in items.items()},
           "dhr_gt_side_and_unexplained_kj_kwh": total - controllable,
           "hr_controllable_kj_kwh": controllable}
    e_year = p_net * prices.annual_hours
    gap["fuel_controllable_gj_yr"] = max(controllable, 0.0) * e_year / 1e6
    gap["fuel_controllable_cost_yr"] = gap["fuel_controllable_gj_yr"] * prices.fuel_per_gj
    gap["co2_controllable_t_yr"] = gap["fuel_controllable_gj_yr"] * prices.co2_kg_per_gj / 1000.0
    if idx["q_db_kw"] > 0:
        idx["duct_burner_fuel_share"] = idx["q_db_kw"] / idx["q_fuel_kw"]

    diag = _diagnose(x, idx, gap, unc, ref)
    return CCResult(idx, gap, unc, diag, CC_ASSUMPTIONS, cur.source, len(d))


def _diagnose(x, idx, gap, unc, ref: CCReference) -> List[Dict]:
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    if gap["dhr_stack_temperature_kj_kwh"] > 0 and x["t_stack_c"] > (ref.t_stack_ref_c or 1e9) + 5.0:
        add("CC-S01", "HRSG stack temperature above reference",
            f"{x['t_stack_c']:.0f} degC vs {ref.t_stack_ref_c:.0f} degC; costs {gap['dhr_stack_temperature_kj_kwh']:.0f} kJ/kWh",
            ["clean HRSG gas-side surfaces", "check feedwater/condensate temperature and economizer bypass",
             "check HRSG diverter damper leakage (if any)"])
    if ref.eta_bottoming_ref and idx["eta_bottoming"] < ref.eta_bottoming_ref - 0.01:
        add("CC-B01", "Bottoming (steam) cycle efficiency low",
            f"{idx['eta_bottoming']*100:.1f} % vs reference {ref.eta_bottoming_ref*100:.1f} %; costs {gap['dhr_bottoming_cycle_efficiency_kj_kwh']:.0f} kJ/kWh",
            ["check ST condenser back-pressure and air in-leakage", "check steam bypass and drain valves for leakage",
             "check HRSG steam pressure/temperature and attemperator spray"])
    if ref.p_cond_ref_kpa and x.get("p_cond_kpa", 0) > ref.p_cond_ref_kpa * 1.15:
        add("CC-K01", "Condenser pressure above reference",
            f"{x['p_cond_kpa']:.1f} kPa vs {ref.p_cond_ref_kpa:.1f} kPa (not costed; see assumptions)",
            ["check cooling-water flow and temperature", "tube cleaning", "air-leak test"])
    if idx.get("duct_burner_fuel_share", 0) > 0.15:
        add("CC-D01", "High duct-burner fuel share",
            f"duct burner supplies {idx['duct_burner_fuel_share']*100:.0f} % of the fuel energy (lower marginal efficiency than the GT path)",
            ["review dispatch: raise GT load before firing duct burners", "check steam demand set-point"], controllable=False)
    if idx["load_frac"] < 0.75:
        add("CC-L01", "Part-load operation", f"load {idx['load_frac']*100:.0f} % of ISO rating",
            ["dispatch fewer, fuller units", "review GT IGV and steam-cycle sliding-pressure schedule"], controllable=False)
    resid = gap["dhr_gt_side_and_unexplained_kj_kwh"]
    if resid > unc["hr_net_kj_kwh_u95"]:
        add("CC-G01", "Gas-turbine side or unexplained heat-rate excess",
            f"{resid:.0f} kJ/kWh not attributed to stack or bottoming cycle (> uncertainty {unc['hr_net_kj_kwh_u95']:.0f}); "
            f"GT efficiency {idx['eta_gt']*100:.1f} %",
            ["run the GT module on the GT data (compressor wash, filters)", "check fuel flow/LHV and meter calibration"],
            controllable=False)
    return out

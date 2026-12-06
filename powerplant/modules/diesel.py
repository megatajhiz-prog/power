"""Diesel / gas-engine generator (DG) performance module - SRS section 8.

Works on the mean of a validated steady-state window. Indicators:
  * electrical efficiency (LHV), specific fuel consumption (SFC, g/kWh), load fraction of the site capability
  * SFC corrected to reference ambient conditions and compared with the part-load reference (OEM SFC at rated
    load x part-load curve): excess fuel, cost and CO2
  * heat balance: jacket-water heat (measured), exhaust heat (from the energy balance), waste-heat recovery potential
  * engine-health indicators: exhaust-temperature spread, charge-air pressure ratio and temperature, lube-oil
    consumption (compared only with user-supplied references: no limits are built in)
  * uncertainty of SFC (Taylor propagation)

The ambient derating coefficient, the SFC ambient coefficient and the part-load SFC curve are GENERIC placeholders
(result carries `correction_source`); load OEM data before using numbers for decisions.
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

DG_ASSUMPTIONS = [
    "power derating above the reference ambient temperature and the SFC ambient correction are generic coefficients",
    "exhaust heat = fuel heat - electrical power - jacket heat - other losses (other_loss_frac of fuel heat)",
    "exhaust gas properties from the built-in lean-exhaust ideal-gas model (reference 25 degC)",
    "jacket water: rho = 1000 kg/m3, cp = 4.186 kJ/kg.K",
    "recoverable exhaust heat = exhaust heat above t_stack_min_c x heat-exchanger effectiveness",
]
REQUIRED = ["p_el_kw", "fuel_flow_kg_s", "fuel_lhv_kj_kg", "t_amb_c", "p_amb_kpa"]


@dataclass
class DGReference:
    rated_power_kw: float
    sfc_ref_g_kwh: float                       # OEM SFC at rated load and reference conditions
    t_ref_c: float = 25.0
    derate_per_k: float = 0.005                # relative power loss per K above t_ref_c (generic)
    sfc_per_k: float = 0.00025                 # relative SFC increase per K above t_ref_c (generic)
    other_loss_frac: float = 0.05              # radiation, oil cooler etc. as share of fuel heat
    t_stack_min_c: float = 180.0               # lowest allowed exhaust temperature (acid dew point + margin)
    hx_effectiveness: float = 0.85
    boiler_eff: float = 0.90                   # of the plant that the recovered heat would displace
    exh_spread_max_c: float = 40.0             # generic alarm level for the cylinder exhaust spread
    t_charge_ref_c: Optional[float] = None
    pr_charge_ref: Optional[float] = None
    lube_ref_g_kwh: Optional[float] = None
    part_load: PartLoadCurve = field(default_factory=lambda: PartLoadCurve(
        np.array([0.25, 0.50, 0.75, 1.00]), np.array([1.30, 1.08, 1.02, 1.00])))


@dataclass
class DGResult:
    indices: Dict[str, float]
    gap: Dict[str, float]
    waste_heat: Dict[str, float]
    uncertainty: Dict[str, float]
    contributions: Dict[str, float]
    diagnoses: List[Dict]
    assumptions: List[str]
    correction_source: str
    n_samples: int


def _core(x: Dict[str, float]) -> Dict[str, float]:
    q_fuel = x["fuel_flow_kg_s"] * x["fuel_lhv_kj_kg"]
    return {"q_fuel_kw": q_fuel, "eta_el": x["p_el_kw"] / q_fuel,
            "sfc_g_kwh": x["fuel_flow_kg_s"] * 3.6e6 / x["p_el_kw"]}


def analyze(df: pd.DataFrame, ref: DGReference, prices: Optional[Prices] = None) -> DGResult:
    prices = prices or Prices()
    missing = [c for c in REQUIRED if c not in df]
    if missing:
        raise KeyError(f"missing required columns: {missing}")
    d = df.dropna(subset=REQUIRED)
    if d.empty:
        raise ValueError("no usable samples")
    x = {k: float(v) for k, v in d.mean(numeric_only=True).items()}
    if x["p_el_kw"] <= 0:
        raise ValueError("engine is not producing power in the selected window")
    idx = _core(x)
    dt = max(x["t_amb_c"] - ref.t_ref_c, 0.0)
    capability = ref.rated_power_kw * (1.0 - ref.derate_per_k * dt)
    idx["capability_kw"] = capability
    idx["load_frac"] = x["p_el_kw"] / capability
    idx["load_frac_rated"] = x["p_el_kw"] / ref.rated_power_kw
    idx["sfc_corr_g_kwh"] = idx["sfc_g_kwh"] / (1.0 + ref.sfc_per_k * dt)
    if x.get("lube_oil_flow_kg_h") is not None:
        idx["lube_g_kwh"] = x["lube_oil_flow_kg_h"] * 1000.0 / x["p_el_kw"]
    if "p_charge_kpa" in x:
        idx["pressure_ratio_charge"] = x["p_charge_kpa"] / x["p_amb_kpa"]
    if x.get("water_makeup_m3_h") is not None:
        idx["makeup_m3_mwh"] = x["water_makeup_m3_h"] / (x["p_el_kw"] / 1000.0)

    # ---- uncertainty ---------------------------------------------------------
    vm = variable_map("DG")
    sig = {k: vm[k].sigma for k in x if k in vm and vm[k].sigma is not None}
    u, contrib = propagate(lambda **kw: _core({**x, **kw})["sfc_g_kwh"], x, sig)
    unc = {"sfc_g_kwh_u95": 2 * u, "sfc_rel_u95": 2 * u / idx["sfc_g_kwh"]}

    # ---- fuel gap against the part-load reference -----------------------------
    load_ref = float(np.clip(idx["load_frac"], 0.25, 1.0))
    part = float(ref.part_load(load_ref))
    sfc_ref = ref.sfc_ref_g_kwh * part
    gap = {"sfc_ref_g_kwh": sfc_ref, "sfc_gap_g_kwh": idx["sfc_corr_g_kwh"] - sfc_ref,
           "sfc_gap_frac": idx["sfc_corr_g_kwh"] / sfc_ref - 1.0}
    excess_kg_h = max(gap["sfc_gap_g_kwh"], 0.0) * x["p_el_kw"] / 1000.0
    excess_gj_yr = excess_kg_h * prices.annual_hours * x["fuel_lhv_kj_kg"] / 1e6
    gap.update({"fuel_excess_gj_yr": excess_gj_yr, "fuel_excess_cost_yr": excess_gj_yr * prices.fuel_per_gj,
                "co2_excess_t_yr": excess_gj_yr * prices.co2_kg_per_gj / 1000.0})

    # ---- heat balance and waste-heat potential ----------------------------------
    wh: Dict[str, float] = {}
    q_fuel, p = idx["q_fuel_kw"], x["p_el_kw"]
    q_jacket = 0.0
    if {"t_jacket_in_c", "t_jacket_out_c", "jacket_flow_m3_h"} <= set(x):
        q_jacket = x["jacket_flow_m3_h"] * 1000.0 / 3600.0 * 4.186 * (x["t_jacket_out_c"] - x["t_jacket_in_c"])
        wh["jacket_heat_kw"] = q_jacket
    q_exh = q_fuel * (1.0 - ref.other_loss_frac) - p - q_jacket
    wh["exhaust_heat_kw"] = q_exh
    if "t_exh_mean_c" in x and q_exh > 0:
        g = thermo.EXHAUST
        m_exh = q_exh / (g.h(x["t_exh_mean_c"]) - g.h(25.0))
        q_rec = max(m_exh * (g.h(x["t_exh_mean_c"]) - g.h(ref.t_stack_min_c)), 0.0) * ref.hx_effectiveness
        wh["exhaust_flow_est_kg_s"] = m_exh
        wh["exhaust_recoverable_kw"] = q_rec
    wh["recoverable_total_kw"] = wh.get("exhaust_recoverable_kw", 0.0) + q_jacket
    wh["recoverable_frac_of_fuel"] = wh["recoverable_total_kw"] / q_fuel
    wh["recoverable_gj_yr"] = wh["recoverable_total_kw"] * 3600.0 * prices.annual_hours / 1e6
    wh["fuel_displaced_value_yr"] = wh["recoverable_gj_yr"] / ref.boiler_eff * prices.fuel_per_gj
    idx["heat_balance_other_frac"] = ref.other_loss_frac

    diag = _diagnose(x, idx, gap, wh, unc, ref)
    return DGResult(idx, gap, wh, unc, {k: 2 * v for k, v in list(contrib.items())[:5]}, diag, DG_ASSUMPTIONS,
                    "generic", len(d))


def _diagnose(x, idx, gap, wh, unc, ref: DGReference) -> List[Dict]:
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    thr = max(0.02, unc["sfc_rel_u95"])
    if gap["sfc_gap_frac"] > thr:
        add("DG-S01", "Fuel consumption above the part-load reference",
            f"SFC {idx['sfc_corr_g_kwh']:.1f} g/kWh (corrected) vs reference {gap['sfc_ref_g_kwh']:.1f} g/kWh "
            f"(+{gap['sfc_gap_frac']*100:.1f} %, u95 +-{unc['sfc_rel_u95']*100:.1f} %)",
            ["check injectors, injection timing and fuel-rack settings", "check turbocharger and charge-air cooler fouling",
             "check air filter and exhaust back-pressure", "check fuel flow meter and LHV"])
    if x.get("t_exh_spread_c", 0.0) > ref.exh_spread_max_c:
        add("DG-T01", "Large exhaust-temperature spread across cylinders",
            f"{x['t_exh_spread_c']:.0f} K vs alarm level {ref.exh_spread_max_c:.0f} K",
            ["inspect injectors and valves of the hot/cold cylinders", "check cylinder balance and compression"])
    if ref.t_charge_ref_c is not None and x.get("t_charge_c", -1e9) > ref.t_charge_ref_c + 10.0:
        add("DG-C01", "Charge-air temperature above reference",
            f"{x['t_charge_c']:.0f} degC vs {ref.t_charge_ref_c:.0f} degC",
            ["clean the charge-air cooler (air and water side)", "check cooling-water temperature and flow"])
    if ref.pr_charge_ref is not None and idx.get("pressure_ratio_charge", 1e9) < ref.pr_charge_ref * 0.95:
        add("DG-C02", "Charge-air pressure ratio below reference",
            f"{idx['pressure_ratio_charge']:.2f} vs {ref.pr_charge_ref:.2f}",
            ["inspect/clean turbocharger compressor and turbine", "check air filter and charge-air leakage"])
    if idx["load_frac"] < 0.4:
        add("DG-L01", "Low-load operation",
            f"load {idx['load_frac']*100:.0f} % of site capability; reference SFC already +{(gap['sfc_ref_g_kwh']/ref.sfc_ref_g_kwh-1)*100:.0f} % vs rated",
            ["dispatch fewer, fuller engines", "check for wet stacking (low exhaust temperature, deposits)"], controllable=False)
    if ref.lube_ref_g_kwh is not None and idx.get("lube_g_kwh", 0.0) > ref.lube_ref_g_kwh * 1.5:
        add("DG-O01", "Lube-oil consumption above reference",
            f"{idx['lube_g_kwh']:.2f} g/kWh vs {ref.lube_ref_g_kwh:.2f} g/kWh",
            ["check piston rings, liners and valve guides", "check oil leaks and separator losses"])
    if wh["recoverable_frac_of_fuel"] > 0.05:
        add("DG-H01", "Recoverable waste heat",
            f"~{wh['recoverable_total_kw']:.0f} kW ({wh['recoverable_frac_of_fuel']*100:.0f} % of fuel heat): "
            f"exhaust {wh.get('exhaust_recoverable_kw', 0):.0f} kW, jacket {wh.get('jacket_heat_kw', 0):.0f} kW",
            ["exhaust-gas boiler / organic Rankine cycle", "absorption chiller for cooling", "jacket water for hot water or process heat"],
            controllable=True)
    return out

"""Gas turbine (GT) performance module - SRS section 4.

Pipeline for a DataFrame of validated, steady-state samples:
    1. raw indices      : thermal efficiency, heat rate (LHV), load factor, compressor efficiency
    2. ISO correction   : power and heat rate corrected to ISO (15 degC, 101.325 kPa)
    3. gap analysis     : ambient (uncontrollable) / inlet-exhaust losses (controllable) / degradation
    4. diagnosis        : rule-based causes and candidate actions
    5. uncertainty      : first-order propagation of sensor sigma to eta and heat rate

IMPORTANT: the default correction curves are GENERIC placeholders typical of a
heavy-duty industrial GT. Every result carries `correction_source`; replace the
curves with OEM data (`CorrectionCurves.from_oem`) before using numbers for
decisions. Part-load heat-rate reference is likewise generic unless supplied.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

from ..core import thermo
from ..variables import variable_map
from .common import Prices  # noqa: F401  (re-exported for backward compatibility)

ISO_T_C = 15.0
ISO_P_KPA = 101.325
RELEVANT_COLS = ["p_el_kw", "fuel_flow_kg_s", "fuel_lhv_kj_kg", "t_amb_c", "p_amb_kpa"]


# ---------------------------------------------------------------- references
@dataclass
class CorrectionCurves:
    """Multiplicative correction factors relative to ISO conditions.

    Measured = ISO-value * factor  =>  ISO-value = measured / factor.
    """
    t_amb_c: np.ndarray                 # x axis
    power_factor: np.ndarray            # P(T)/P(ISO) at that ambient temperature
    hr_factor: np.ndarray               # HR(T)/HR(ISO)
    k_dp_in_power: float = -0.0140      # relative power change per kPa of extra inlet loss
    k_dp_in_hr: float = 0.0040          # relative HR change per kPa of extra inlet loss
    k_dp_ex_power: float = -0.0015      # per kPa of extra exhaust loss
    k_dp_ex_hr: float = 0.0015
    part_load_hr: Optional[Tuple[np.ndarray, np.ndarray]] = None  # (load fraction, HR/HR_full)
    source: str = "generic"

    @staticmethod
    def generic() -> "CorrectionCurves":
        t = np.array([-10, 0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50], float)
        # ~ -0.7 %/K above 15 degC, flatter below; heat rate +0.12 %/K above 15 degC
        pf = np.array([1.205, 1.130, 1.085, 1.040, 1.000, 0.960, 0.924, 0.888, 0.852, 0.815, 0.780, 0.745])
        hf = np.array([0.977, 0.985, 0.989, 0.994, 1.000, 1.006, 1.012, 1.018, 1.024, 1.030, 1.037, 1.044])
        load = np.array([0.30, 0.40, 0.50, 0.60, 0.70, 0.80, 0.90, 1.00])
        plhr = np.array([1.46, 1.31, 1.20, 1.12, 1.065, 1.030, 1.010, 1.000])
        return CorrectionCurves(t, pf, hf, part_load_hr=(load, plhr), source="generic")

    @staticmethod
    def from_oem(t_amb_c, power_factor, hr_factor, part_load=None, **k) -> "CorrectionCurves":
        t = np.asarray(t_amb_c, float)
        if np.any(np.diff(t) <= 0):
            raise ValueError("t_amb_c must be strictly increasing")
        pl = None if part_load is None else (np.asarray(part_load[0], float), np.asarray(part_load[1], float))
        return CorrectionCurves(t, np.asarray(power_factor, float), np.asarray(hr_factor, float),
                                part_load_hr=pl, source="oem", **k)

    # interpolation helpers (np.interp holds the end values outside the range)
    def f_power_t(self, t):
        return np.interp(t, self.t_amb_c, self.power_factor)

    def f_hr_t(self, t):
        return np.interp(t, self.t_amb_c, self.hr_factor)

    def f_hr_load(self, load):
        if self.part_load_hr is None:
            return np.ones_like(np.asarray(load, float))
        x, y = self.part_load_hr
        return np.interp(load, x, y)


@dataclass
class GTReference:
    rated_power_iso_kw: float
    design_hr_iso_kj_kwh: float                  # at ISO, full load, design losses
    baseline_hr_iso_kj_kwh: Optional[float] = None   # best verified after last major overhaul
    baseline_power_iso_kw: Optional[float] = None
    dp_inlet_ref_pa: float = 800.0               # design inlet loss
    dp_exhaust_ref_pa: float = 1500.0            # design exhaust loss
    eta_comp_ref: Optional[float] = None         # design/baseline compressor isentropic efficiency
    curves: CorrectionCurves = field(default_factory=CorrectionCurves.generic)


# ------------------------------------------------------------------- results
@dataclass
class GTResult:
    samples: pd.DataFrame                # per-sample indices
    summary: Dict[str, float]            # means over the samples
    gap: Dict[str, float]
    uncertainty: Dict[str, float]
    diagnoses: List[Dict]
    correction_source: str
    n_used: int


def _p_ratio_inlet(p_amb_kpa, dp_in_pa):
    return p_amb_kpa - dp_in_pa / 1000.0


def compute_samples(df: pd.DataFrame, ref: GTReference) -> pd.DataFrame:
    """Per-sample indices. df columns follow powerplant.variables (canonical units)."""
    for c in RELEVANT_COLS:
        if c not in df:
            raise KeyError(f"missing required column '{c}'")
    d = df.copy()
    cur = ref.curves
    out = pd.DataFrame(index=d.index)

    p = d["p_el_kw"].astype(float)
    mf = d["fuel_flow_kg_s"].astype(float)
    lhv = d["fuel_lhv_kj_kg"].astype(float)
    t = d["t_amb_c"].astype(float)
    pa = d["p_amb_kpa"].astype(float)
    dp_in = d["dp_inlet_pa"].astype(float) if "dp_inlet_pa" in d else pd.Series(ref.dp_inlet_ref_pa, index=d.index)
    dp_ex = d["dp_exhaust_pa"].astype(float) if "dp_exhaust_pa" in d else pd.Series(ref.dp_exhaust_ref_pa, index=d.index)

    q_fuel = mf * lhv                                        # kW thermal
    out["p_el_kw"] = p
    out["eta_th"] = p / q_fuel
    out["hr_kj_kwh"] = 3600.0 / out["eta_th"]

    # --- corrections -----------------------------------------------------
    f_pt = cur.f_power_t(t)
    f_ht = cur.f_hr_t(t)
    f_pp = pa / ISO_P_KPA                                    # power ~ air density ~ pressure
    d_in = (dp_in - ref.dp_inlet_ref_pa) / 1000.0            # kPa above design
    d_ex = (dp_ex - ref.dp_exhaust_ref_pa) / 1000.0
    f_p_dp = (1 + cur.k_dp_in_power * d_in) * (1 + cur.k_dp_ex_power * d_ex)
    f_h_dp = (1 + cur.k_dp_in_hr * d_in) * (1 + cur.k_dp_ex_hr * d_ex)

    out["p_corr_amb_kw"] = p / (f_pt * f_pp)                 # ambient correction only
    # load fraction = power relative to what the machine can deliver at THIS ambient (not at ISO), so that a unit at
    # base load on a hot day is not mistaken for a part-load unit. Limitation: base load with real degradation reads
    # as slightly below 100 % load; pass dispatch information if this matters.
    out["load_frac"] = out["p_corr_amb_kw"] / ref.rated_power_iso_kw
    out["p_corr_iso_kw"] = p / (f_pt * f_pp * f_p_dp)        # ambient + inlet/exhaust loss to design
    out["hr_corr_amb_kj_kwh"] = out["hr_kj_kwh"] / f_ht
    out["hr_corr_iso_kj_kwh"] = out["hr_kj_kwh"] / (f_ht * f_h_dp)
    out["f_p_dp"] = f_p_dp
    out["f_h_dp"] = f_h_dp

    # --- compressor ---------------------------------------------------------
    if {"p_comp_out_kpa", "t_comp_out_c"} <= set(d.columns):
        p_in = _p_ratio_inlet(pa, dp_in)
        eta_c = []
        for ti, to, pi, po in zip(t, d["t_comp_out_c"], p_in, d["p_comp_out_kpa"]):
            try:
                eta_c.append(thermo.compressor_efficiency(ti, to, pi, po))
            except Exception:  # noqa: BLE001  (bad sample -> NaN)
                eta_c.append(np.nan)
        out["eta_comp"] = eta_c
        out["pressure_ratio"] = d["p_comp_out_kpa"] / p_in
    return out


# --------------------------------------------------------------- uncertainty
def uncertainty(df: pd.DataFrame, samples: pd.DataFrame) -> Dict[str, float]:
    """95 % (k=2) uncertainty of the *mean* eta and heat rate, relative first-order propagation.

    Random sensor noise averages out over n samples; the systematic sensor error (sigma) does not.
    We therefore take the calibration sigma as fully systematic (conservative).
    """
    vm = variable_map("GT")

    def rel(name: str, col: str) -> float:
        s = vm[name].sigma
        if s is None:
            return 0.0
        m = float(df[col].mean())
        return abs(s / m) if m else 0.0

    r_p, r_m, r_l = rel("p_el_kw", "p_el_kw"), rel("fuel_flow_kg_s", "fuel_flow_kg_s"), rel("fuel_lhv_kj_kg", "fuel_lhv_kj_kg")
    r_eta = math.sqrt(r_p ** 2 + r_m ** 2 + r_l ** 2)
    eta = float(samples["eta_th"].mean())
    hr = float(samples["hr_kj_kwh"].mean())
    out = {"eta_th_u95": 2 * r_eta * eta, "hr_u95_kj_kwh": 2 * r_eta * hr, "rel_u95": 2 * r_eta}
    return out


# ---------------------------------------------------------------- gap & cost
def gap_analysis(samples: pd.DataFrame, ref: GTReference, prices: Prices) -> Dict[str, float]:
    s = samples.mean(numeric_only=True)
    e_year_kwh = s["p_el_kw"] * prices.annual_hours                              # annual energy at the observed output

    # power (at ISO)
    p_total = max(ref.rated_power_iso_kw - s["p_corr_amb_kw"], 0.0)
    p_dp = max(s["p_corr_iso_kw"] - s["p_corr_amb_kw"], 0.0)                     # controllable: inlet/exhaust losses
    p_degr = max(ref.rated_power_iso_kw - s["p_corr_iso_kw"], 0.0)
    p_base = (ref.rated_power_iso_kw - ref.baseline_power_iso_kw) if ref.baseline_power_iso_kw else None

    # heat rate: reference at the observed load
    load = float(np.clip(s["load_frac"], 0.3, 1.0))
    part = float(ref.curves.f_hr_load(load))
    hr_ref_design = ref.design_hr_iso_kj_kwh * part
    hr_ref_base = ref.baseline_hr_iso_kj_kwh * part if ref.baseline_hr_iso_kj_kwh else None
    hr_gap_total = s["hr_corr_amb_kj_kwh"] - hr_ref_design        # vs design, ambient removed only
    hr_gap_dp = s["hr_corr_amb_kj_kwh"] - s["hr_corr_iso_kj_kwh"]  # controllable inlet/exhaust loss part
    hr_gap_degr = s["hr_corr_iso_kj_kwh"] - hr_ref_design
    hr_inherent = (hr_ref_base - hr_ref_design) if hr_ref_base is not None else None
    hr_recoverable = (s["hr_corr_iso_kj_kwh"] - hr_ref_base) if hr_ref_base is not None else None

    def fuel_gj(dhr):  # extra fuel (GJ/yr) for a heat-rate excess dhr [kJ/kWh]
        return dhr * e_year_kwh / 1e6

    # recoverable part = (loss in inlet/exhaust) + (degradation above baseline); if no baseline all degradation is
    # reported as 'maintenance_or_inherent'
    hr_controllable = hr_gap_dp + (hr_recoverable if hr_recoverable is not None else 0.0)
    gap = {
        "load_frac": float(s["load_frac"]),
        "hr_ref_design_kj_kwh": hr_ref_design,
        "hr_corr_amb_kj_kwh": float(s["hr_corr_amb_kj_kwh"]),
        "hr_gap_total_kj_kwh": hr_gap_total,
        "hr_gap_dp_kj_kwh": hr_gap_dp,
        "hr_gap_degradation_kj_kwh": hr_gap_degr,
        "hr_gap_inherent_kj_kwh": hr_inherent if hr_inherent is not None else float("nan"),
        "hr_gap_recoverable_kj_kwh": hr_recoverable if hr_recoverable is not None else float("nan"),
        "p_gap_total_kw": p_total,
        "p_gap_dp_kw": p_dp,
        "p_gap_degradation_kw": p_degr,
        "p_gap_inherent_kw": p_base if p_base is not None else float("nan"),
        "fuel_excess_gj_yr": fuel_gj(max(hr_gap_total, 0.0)),
        "fuel_controllable_gj_yr": fuel_gj(max(hr_controllable, 0.0)),
    }
    gap["fuel_excess_cost_yr"] = gap["fuel_excess_gj_yr"] * prices.fuel_per_gj
    gap["fuel_controllable_cost_yr"] = gap["fuel_controllable_gj_yr"] * prices.fuel_per_gj
    gap["co2_excess_t_yr"] = gap["fuel_excess_gj_yr"] * prices.co2_kg_per_gj / 1000.0
    gap["co2_controllable_t_yr"] = gap["fuel_controllable_gj_yr"] * prices.co2_kg_per_gj / 1000.0
    gap["power_loss_dp_mwh_yr"] = p_dp * prices.annual_hours / 1000.0
    gap["power_loss_dp_value_yr"] = p_dp * prices.annual_hours * prices.electricity_per_kwh
    return gap


# --------------------------------------------------------------- inlet cooling
def evaluate_inlet_cooling(t_amb_c: float, rh_pct: float, air_flow_kg_s: float, p_el_kw: float,
                           ref: GTReference, prices: Prices, effectiveness: float = 0.85,
                           hours_per_year: float = 1500.0) -> Dict[str, float]:
    """Evaporative cooling / fogging: power gain, water use and net annual value.

    New inlet temperature = T - eff * (T - Twb). Water evaporated = m_air * cp * dT / h_fg.
    `hours_per_year` = hours with the cooler in service (hot hours).
    """
    twb = thermo.wet_bulb_c(t_amb_c, rh_pct)
    t_new = t_amb_c - effectiveness * max(t_amb_c - twb, 0.0)
    gain_frac = float(ref.curves.f_power_t(t_new) / ref.curves.f_power_t(t_amb_c) - 1.0)
    dP = p_el_kw * gain_frac
    h_fg = 2450.0  # kJ/kg at ~25 degC
    cp = thermo.AIR.cp(0.5 * (t_amb_c + t_new))
    w_kg_s = air_flow_kg_s * cp * (t_amb_c - t_new) / h_fg
    water_m3_yr = w_kg_s * 3600.0 * hours_per_year / 1000.0
    value = dP * hours_per_year * prices.electricity_per_kwh
    cost = water_m3_yr * prices.water_per_m3
    return {"t_wb_c": twb, "t_inlet_new_c": t_new, "power_gain_frac": gain_frac, "power_gain_kw": dP,
            "water_kg_s": w_kg_s, "water_m3_yr": water_m3_yr, "gain_value_yr": value,
            "water_cost_yr": cost, "net_value_yr": value - cost,
            "water_m3_per_mwh_gained": water_m3_yr / max(dP * hours_per_year / 1000.0, 1e-9)}


# ----------------------------------------------------------------- diagnosis
def diagnose(samples: pd.DataFrame, df: pd.DataFrame, ref: GTReference, gap: Dict[str, float],
             unc: Dict[str, float], prices: Prices) -> List[Dict]:
    s = samples.mean(numeric_only=True)
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    # 1. compressor fouling
    if "eta_comp" in samples and ref.eta_comp_ref and not np.isnan(s.get("eta_comp", np.nan)):
        d = ref.eta_comp_ref - s["eta_comp"]
        if d > 0.015:
            add("GT-C01", "Compressor fouling / degradation",
                f"isentropic efficiency {s['eta_comp']*100:.1f} % vs reference {ref.eta_comp_ref*100:.1f} % (-{d*100:.1f} pts)",
                ["online/offline compressor wash", "review inlet filtration class"])
    # 2. inlet filter
    if "dp_inlet_pa" in df:
        dpi = df["dp_inlet_pa"].mean()
        if dpi - ref.dp_inlet_ref_pa > 300:
            add("GT-F01", "High inlet pressure loss (filter loading)",
                f"inlet loss {dpi:.0f} Pa vs design {ref.dp_inlet_ref_pa:.0f} Pa; costs {gap['p_gap_dp_kw']:.0f} kW",
                ["replace or clean filters", "pulse-clean schedule", "upgrade filter class"])
    # 3. exhaust loss
    if "dp_exhaust_pa" in df:
        dpe = df["dp_exhaust_pa"].mean()
        if dpe - ref.dp_exhaust_ref_pa > 500:
            add("GT-E01", "High exhaust pressure loss",
                f"exhaust loss {dpe:.0f} Pa vs design {ref.dp_exhaust_ref_pa:.0f} Pa",
                ["inspect HRSG/stack for fouling or damper position"])
    # 4. hot ambient -> inlet cooling
    t = float(df["t_amb_c"].mean())
    if t >= 28 and "air_flow_kg_s" in df and "rh_pct" in df:
        ev = evaluate_inlet_cooling(t, float(df["rh_pct"].mean()), float(df["air_flow_kg_s"].mean()),
                                    float(df["p_el_kw"].mean()), ref, prices)
        if ev["net_value_yr"] > 0:
            add("GT-A01", "High inlet air temperature",
                f"T_amb {t:.1f} degC; evaporative cooling gives +{ev['power_gain_kw']:.0f} kW using "
                f"{ev['water_m3_yr']:.0f} m3/yr ({ev['water_m3_per_mwh_gained']:.2f} m3 per MWh gained)",
                ["evaporative cooler / fogging", "chiller (if water-limited)"], controllable=False)
    # 5. part load
    if s["load_frac"] < 0.7:
        pen = gap["hr_ref_design_kj_kwh"] / ref.design_hr_iso_kj_kwh - 1
        add("GT-L01", "Part-load operation",
            f"load {s['load_frac']*100:.0f} % of ISO rating; reference heat rate already +{pen*100:.0f} % vs full load",
            ["load dispatch to fewer, fuller units", "IGV schedule optimisation"])
    # 6. significance of the residual degradation
    resid = gap["hr_gap_degradation_kj_kwh"]
    if resid > unc["hr_u95_kj_kwh"] and not any(x["code"] == "GT-C01" for x in out):
        add("GT-D01", "Unexplained heat-rate degradation",
            f"corrected HR exceeds design by {resid:.0f} kJ/kWh (> uncertainty {unc['hr_u95_kj_kwh']:.0f})",
            ["borescope / hot-gas-path inspection", "combustion tuning", "check sensor calibration"])
    return out


# ------------------------------------------------------------------- driver
def analyze(df: pd.DataFrame, ref: GTReference, prices: Optional[Prices] = None,
            quality: Optional[pd.DataFrame] = None) -> GTResult:
    """Analyse validated steady-state GT data. `quality` (from core.validation) restricts rows to usable ones."""
    prices = prices or Prices()
    d = df
    if quality is not None:
        from ..core.validation import usable
        d = df[usable(quality, [c for c in RELEVANT_COLS if c in df.columns])]
    d = d.dropna(subset=RELEVANT_COLS)
    if d.empty:
        raise ValueError("no usable samples after validation")
    samples = compute_samples(d, ref)
    unc = uncertainty(d, samples)
    gap = gap_analysis(samples, ref, prices)
    summary = {k: float(v) for k, v in samples.mean(numeric_only=True).items()}
    diag = diagnose(samples, d, ref, gap, unc, prices)
    return GTResult(samples, summary, gap, unc, diag, ref.curves.source, len(d))

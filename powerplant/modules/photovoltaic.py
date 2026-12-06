"""Photovoltaic plant (PV) performance module - SRS section 11.

Works on a time series (DatetimeIndex) of irradiance, temperature and AC power. Indicators (rows with G >= g_min):
  * performance ratio PR and temperature-corrected PR (IEC 61724 style), specific yield
  * inverter efficiency (when DC power is measured), DC/AC loading, clipping loss
  * expected AC power from G, module temperature and the reference PR; the shortfall is split row by row into
    soiling, availability and an unexplained remainder (degradation, mismatch, inverter, shading, sensor error)
  * module-temperature check against a NOCT model; the NOCT model is used when t_mod is not measured
  * cleaning-water intensity, avoided CO2 (uses `emissions.pv_avoided_co2_t`), annual value of the shortfall
  * uncertainty of the PR (Taylor propagation)

`pr_ref_tc` (temperature-corrected design/commissioning PR) is a user reference; the built-in default is a GENERIC value
and the result carries `correction_source`. Thresholds are generic and listed in the assumptions.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from ..core.uncertainty import propagate
from ..variables import variable_map
from .common import Prices
from .emissions import pv_avoided_co2_t

PV_ASSUMPTIONS = [
    "only rows with irradiance >= g_min (default 300 W/m2) are used; clipped rows (p_ac >= 98 % of the inverter rating) are excluded from PR",
    "expected power = p_stc x G/1000 x (1 + gamma x (T_mod - 25)) x pr_ref_tc, limited to the inverter rating",
    "if t_mod is not measured: T_mod = T_amb + G x (NOCT - 20)/800 (generic NOCT 45 degC)",
    "shortfall split in sequence: soiling (soiling_ratio), then availability, remainder = unexplained",
    "annual value assumes the window's relative shortfall applies to the whole year (needs annual_poa_kwh_m2); clipping is not extrapolated",
]
REQUIRED = ["g_poa_w_m2", "t_amb_c", "p_ac_kw", "p_stc_kwp", "p_ac_rated_kw"]


@dataclass
class PVReference:
    pr_ref_tc: float = 0.88                   # temperature-corrected design/commissioning PR (user; default generic)
    pr_source: str = "generic"
    gamma_pct_c: float = -0.35                # power temperature coefficient, %/degC (used when not in the data)
    noct_c: float = 45.0
    g_min_w_m2: float = 300.0
    dt_h: Optional[float] = None              # sampling interval; inferred from the index if None
    pr_tol: float = 0.02                      # PR shortfall reported in addition to the uncertainty
    inverter_eff_min: float = 0.96            # generic alarm level (AC/DC, window energy)
    soiling_alarm: float = 0.03               # generic: soiling loss that calls for cleaning
    availability_min_pct: float = 98.0
    t_mod_excess_c: float = 8.0               # measured T_mod above the NOCT model that is flagged
    unexplained_alarm: float = 0.03
    annual_poa_kwh_m2: Optional[float] = None


@dataclass
class PVResult:
    indices: Dict[str, float]
    gap: Dict[str, float]
    losses: Dict[str, float]
    uncertainty: Dict[str, float]
    diagnoses: List[Dict]
    assumptions: List[str]
    correction_source: str
    n_samples: int


def _dt_hours(df: pd.DataFrame, ref: PVReference) -> float:
    if ref.dt_h:
        return ref.dt_h
    if isinstance(df.index, pd.DatetimeIndex) and len(df) > 1:
        return float(np.median(np.diff(df.index.values).astype("timedelta64[s]").astype(float))) / 3600.0
    raise ValueError("sampling interval unknown: use a DatetimeIndex or set ref.dt_h")


def analyze(df: pd.DataFrame, ref: Optional[PVReference] = None, prices: Optional[Prices] = None) -> PVResult:
    ref = ref or PVReference()
    prices = prices or Prices()
    missing = [c for c in REQUIRED if c not in df]
    if missing:
        raise KeyError(f"missing required columns: {missing}")
    dt = _dt_hours(df, ref)
    d = df.dropna(subset=["g_poa_w_m2", "t_amb_c", "p_ac_kw"])
    d = d[d["g_poa_w_m2"] >= ref.g_min_w_m2]
    if d.empty:
        raise ValueError("no samples with enough irradiance")
    p_stc = float(d["p_stc_kwp"].iloc[0])
    p_rated = float(d["p_ac_rated_kw"].iloc[0])
    gamma = (float(d["gamma_pmax_pct_c"].iloc[0]) if "gamma_pmax_pct_c" in d and d["gamma_pmax_pct_c"].notna().any()
             else ref.gamma_pct_c) / 100.0
    g, ta, p_ac = d["g_poa_w_m2"].to_numpy(float), d["t_amb_c"].to_numpy(float), d["p_ac_kw"].to_numpy(float)
    t_noct = ta + g * (ref.noct_c - 20.0) / 800.0
    notes: List[str] = []
    if "t_mod_c" in d and d["t_mod_c"].notna().any():
        t_mod = d["t_mod_c"].fillna(pd.Series(t_noct, index=d.index)).to_numpy(float)
        t_measured = True
    else:
        t_mod, t_measured = t_noct, False
        notes.append("module temperature not measured: NOCT model used")
    tf = 1.0 + gamma * (t_mod - 25.0)

    # ---- indices ----------------------------------------------------------------
    clipped = p_ac >= 0.98 * p_rated
    nc = ~clipped
    idx: Dict[str, float] = {"dc_ac_ratio": p_stc / p_rated, "t_mod_mean_c": float(t_mod.mean()),
                             "poa_kwh_m2": float(g.sum() * dt / 1000.0), "e_ac_kwh": float(p_ac.sum() * dt)}
    idx["specific_yield_kwh_kwp"] = idx["e_ac_kwh"] / p_stc
    if nc.sum() >= 1:
        h_nc = g[nc].sum() * dt / 1000.0
        idx["pr"] = float(p_ac[nc].sum() * dt / (p_stc * h_nc))
        idx["pr_tc"] = float(p_ac[nc].sum() * dt / (p_stc * (g[nc] * tf[nc]).sum() * dt / 1000.0))
    else:
        notes.append("all samples are clipped: PR not available")
    if "p_dc_kw" in d and d["p_dc_kw"].notna().any():
        dc = d["p_dc_kw"].to_numpy(float)
        ok = np.isfinite(dc) & (dc > 0)
        if ok.any():
            idx["inverter_eff"] = float(p_ac[ok].sum() / dc[ok].sum())
    if "wind_m_s" in d:
        idx["wind_mean_m_s"] = float(d["wind_m_s"].mean())

    # ---- expected power and loss split --------------------------------------------
    p_exp_free = p_stc * (g / 1000.0) * tf * ref.pr_ref_tc
    e0 = np.minimum(p_exp_free, p_rated) * dt
    clip_kwh = float(np.maximum(p_exp_free - p_rated, 0.0).sum() * dt)
    sr = d["soiling_ratio"].ffill().fillna(1.0).clip(0, 1).to_numpy(float) if "soiling_ratio" in d else np.ones_like(g)
    av = (d["availability_pct"].ffill().fillna(100.0).clip(0, 100).to_numpy(float) / 100.0
          if "availability_pct" in d else np.ones_like(g))
    e1 = np.minimum(p_exp_free * sr, p_rated) * dt
    e2 = e1 * av
    e_act = p_ac * dt
    short = float(e0.sum() - e_act.sum())
    losses = {"expected_kwh": float(e0.sum()), "actual_kwh": float(e_act.sum()), "shortfall_kwh": short,
              "soiling_kwh": float((e0 - e1).sum()), "availability_kwh": float((e1 - e2).sum()),
              "unexplained_kwh": float(e2.sum() - e_act.sum()), "clipping_kwh": clip_kwh}
    exp_tot = losses["expected_kwh"]
    losses.update({"shortfall_frac": short / exp_tot, "soiling_frac": losses["soiling_kwh"] / exp_tot,
                   "availability_frac": losses["availability_kwh"] / exp_tot,
                   "unexplained_frac": losses["unexplained_kwh"] / exp_tot,
                   "clipping_frac_of_potential": clip_kwh / max(float(p_exp_free.sum() * dt), 1e-9)})
    if t_measured:
        idx["t_mod_excess_c"] = float((t_mod - t_noct).mean())

    # ---- uncertainty of PR (ratio of means, k=2) --------------------------------------
    vm = variable_map("PV")
    xs = {"g_poa_w_m2": float(g[nc].mean()) if nc.any() else float(g.mean()),
          "p_ac_kw": float(p_ac[nc].mean()) if nc.any() else float(p_ac.mean()), "p_stc_kwp": p_stc}
    sig = {k: vm[k].sigma for k in xs if vm[k].sigma is not None}
    u, _ = propagate(lambda **kw: kw["p_ac_kw"] / (kw["p_stc_kwp"] * kw["g_poa_w_m2"] / 1000.0), xs, sig)
    unc = {"pr_u95": 2 * u}

    # ---- gap: annual value, water, CO2 ---------------------------------------------------
    gap: Dict[str, float] = {"pr_ref_tc": ref.pr_ref_tc}
    if "pr_tc" in idx:
        gap["pr_tc_shortfall"] = ref.pr_ref_tc - idx["pr_tc"]
    if ref.annual_poa_kwh_m2 is not None:
        e_year = p_stc * ref.annual_poa_kwh_m2 * ref.pr_ref_tc * float((g * tf).sum() / g.sum())
        gap["annual_expected_kwh"] = e_year
        gap["annual_lost_kwh"] = max(losses["shortfall_frac"], 0.0) * e_year
        gap["annual_lost_value"] = gap["annual_lost_kwh"] * prices.electricity_per_kwh
        gap["annual_soiling_lost_kwh"] = max(losses["soiling_frac"], 0.0) * e_year
    else:
        notes.append("annual_poa_kwh_m2 not supplied: no annual energy or money estimate")
    # energy, CO2 and water use the whole record (also low-irradiance rows), not only the rows used for PR
    e_total = float(df["p_ac_kw"].fillna(0.0).sum() * dt)
    idx["e_ac_total_kwh"] = e_total
    if "grid_ef_kg_kwh" in df and df["grid_ef_kg_kwh"].notna().any():
        idx["avoided_co2_t"] = pv_avoided_co2_t(e_total, float(df["grid_ef_kg_kwh"].dropna().iloc[0]))
    if "water_wash_m3" in df and df["water_wash_m3"].notna().any():
        w = float(df["water_wash_m3"].fillna(0.0).sum())
        idx["wash_water_m3"] = w
        idx["wash_water_m3_mwh"] = w / (e_total / 1000.0)
        if "panel_area_m2" in df and df["panel_area_m2"].notna().any():
            idx["wash_water_l_m2"] = w * 1000.0 / float(df["panel_area_m2"].dropna().iloc[0])

    diag = _diagnose(idx, gap, losses, unc, ref, p_ac[clipped].size / max(len(p_ac), 1))
    return PVResult(idx, gap, losses, unc, diag, PV_ASSUMPTIONS + notes, ref.pr_source, len(d))


def _diagnose(idx, gap, loss, unc, ref: PVReference, clip_share: float) -> List[Dict]:
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    short = gap.get("pr_tc_shortfall", 0.0)
    if short > max(ref.pr_tol, unc["pr_u95"]):
        add("PV-P01", "Temperature-corrected performance ratio below the reference",
            f"PR_tc {idx['pr_tc']:.3f} vs {ref.pr_ref_tc:.3f} (u95 +-{unc['pr_u95']:.3f}); energy shortfall {loss['shortfall_frac']*100:.1f} %",
            ["see the loss split: soiling, availability and unexplained", "check string currents (IV curves, thermography)",
             "verify the irradiance sensor calibration and cleanliness"])
    if loss["soiling_frac"] > ref.soiling_alarm:
        add("PV-S01", "Soiling loss above the cleaning threshold",
            f"soiling loss {loss['soiling_frac']*100:.1f} % of expected energy",
            ["schedule cleaning (compare wash cost and water use with the lost energy)", "consider waterless or robotic cleaning to save water"])
    if "availability_pct" in idx or loss["availability_frac"] > 0:
        if loss["availability_frac"] * 100 > (100.0 - ref.availability_min_pct):
            add("PV-A01", "Plant availability below target",
                f"availability loss {loss['availability_frac']*100:.1f} %",
                ["review inverter trips and grid curtailment log", "check string fuses and combiner boxes"])
    if "inverter_eff" in idx and idx["inverter_eff"] < ref.inverter_eff_min:
        add("PV-I01", "Low inverter efficiency",
            f"AC/DC {idx['inverter_eff']*100:.1f} % vs minimum {ref.inverter_eff_min*100:.1f} %",
            ["check inverter cooling and derating", "check MPPT operation and DC voltage window", "check inverter firmware and fans"])
    if idx.get("t_mod_excess_c", 0.0) > ref.t_mod_excess_c:
        add("PV-T01", "Module temperature above the NOCT model",
            f"+{idx['t_mod_excess_c']:.1f} K vs model",
            ["check back-side ventilation and mounting spacing", "check the temperature sensor attachment"], False)
    if loss["unexplained_frac"] > ref.unexplained_alarm:
        add("PV-U01", "Shortfall not explained by soiling or availability",
            f"unexplained {loss['unexplained_frac']*100:.1f} % of expected energy",
            ["look for degradation, shading growth, mismatch or failed bypass diodes", "check cabling and connector losses"])
    if loss["clipping_frac_of_potential"] > 0.02:
        add("PV-C01", "Inverter clipping",
            f"{loss['clipping_kwh']:.0f} kWh clipped ({loss['clipping_frac_of_potential']*100:.1f} % of potential); DC/AC {idx['dc_ac_ratio']:.2f}",
            ["add inverter capacity or storage for the clipped peak", "accept it if the extra DC capacity is cheaper than inverter capacity"], False)
    return out

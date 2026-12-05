"""Wastewater (effluent) assessment module - SRS section 8-B.

For every stream: flow-weighted concentrations, pollutant loads, compliance
against USER-DEFINED limits (none are built in), thermal load, reuse
potential and rule-based causes/actions. Site level: specific effluent
(m3/MWh), composite compliance index and the cooling-tower salt balance that
links effluent to cycles of concentration.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from ..variables import EFFLUENT_PARAMS

CP_WATER = 4.186          # kJ/kg.K
RHO_WATER = 1000.0        # kg/m3
PARAM = {p.code: p for p in EFFLUENT_PARAMS}
NON_CONC = {"flow_m3_h", "ph", "temp_c", "conductivity_us_cm"}


@dataclass
class EffluentLimit:
    param: str
    kind: str = "max"                 # max | min | range | delta_t
    limit_max: Optional[float] = None
    limit_min: Optional[float] = None
    destination: str = "surface_water"
    standard_name: str = "user-defined"

    def __post_init__(self):
        if self.param not in PARAM and self.kind != "delta_t":
            raise KeyError(f"unknown parameter '{self.param}'")
        if self.kind == "max" and self.limit_max is None:
            raise ValueError("kind 'max' needs limit_max")
        if self.kind == "min" and self.limit_min is None:
            raise ValueError("kind 'min' needs limit_min")
        if self.kind == "range" and not (self.limit_min is not None and self.limit_max is not None
                                         and self.limit_min < self.limit_max):
            raise ValueError("kind 'range' needs limit_min < limit_max")
        if self.kind == "delta_t" and self.limit_max is None:
            raise ValueError("kind 'delta_t' needs limit_max (allowed temperature rise, K)")


@dataclass
class StreamSpec:
    code: str
    stream_type: str
    destination: str = "surface_water"
    receiving_temp_c: Optional[float] = None
    recoverable_frac: Optional[float] = None      # share of the stream that could be reused after treatment


@dataclass
class StreamResult:
    code: str
    stream_type: str
    n_samples: int
    hours: float
    volume_m3: float
    mean_flow_m3_h: float
    params: pd.DataFrame            # per-parameter statistics and compliance
    thermal_load_kw: Optional[float]
    reuse_potential_m3: Optional[float]
    worst_ratio: float
    mean_ratio: float
    status: str                     # compliant | warning | exceeded | no_limits
    diagnoses: List[Dict] = field(default_factory=list)


def compliance_ratio(value: float, lim: EffluentLimit, receiving_temp_c: Optional[float] = None) -> float:
    """Ratio <= 1 means compliant. Direction-aware."""
    if lim.kind == "max":
        return value / lim.limit_max if lim.limit_max else np.inf
    if lim.kind == "min":
        return lim.limit_min / value if value > 0 else np.inf
    if lim.kind == "range":
        mid = 0.5 * (lim.limit_max + lim.limit_min)
        half = 0.5 * (lim.limit_max - lim.limit_min)
        return abs(value - mid) / half
    if lim.kind == "delta_t":
        if receiving_temp_c is None:
            return np.nan
        return (value - receiving_temp_c) / lim.limit_max
    raise ValueError(lim.kind)


def thermal_load_kw(flow_m3_h: float, t_eff_c: float, t_rec_c: float) -> float:
    return flow_m3_h * RHO_WATER / 3600.0 * CP_WATER * (t_eff_c - t_rec_c)


# ------------------------------------------------------------------ stream
def analyze_stream(df: pd.DataFrame, spec: StreamSpec, limits: List[EffluentLimit],
                   below_dl: Optional[pd.DataFrame] = None, warn_at: float = 0.9) -> StreamResult:
    """df: DatetimeIndex, columns per EFFLUENT_PARAMS codes (flow_m3_h required).

    `below_dl` (same shape, bool) marks values reported at the detection limit; they are used as-is
    (conservative, value = detection limit) and the count is reported in `n_below_dl`.
    """
    if "flow_m3_h" not in df:
        raise KeyError("flow_m3_h column is required")
    d = df.sort_index()
    if len(d) < 1:
        raise ValueError("no samples")
    q = d["flow_m3_h"].astype(float)
    # time weights: each sample represents the interval to the next one (last = median interval)
    if len(d) > 1:
        dt = np.diff(d.index.values).astype("timedelta64[s]").astype(float) / 3600.0
        dt = np.append(dt, np.median(dt))
    else:
        dt = np.array([1.0])
    w = q.values * dt                                       # m3 represented by each sample
    volume = float(w.sum())
    hours = float(dt.sum())

    rows = []
    lim_by = {}
    for lim in limits:
        if lim.destination == spec.destination:
            lim_by.setdefault(lim.param, []).append(lim)

    for code in d.columns:
        if code == "flow_m3_h" or code not in PARAM:
            continue
        v = d[code].astype(float)
        ok = v.notna().values
        if not ok.any():
            continue
        wm = float(np.average(v.values[ok], weights=w[ok])) if w[ok].sum() > 0 else float(v[ok].mean())
        r = {"param": code, "unit": PARAM[code].unit, "mean_fw": wm, "max": float(v.max()), "min": float(v.min()),
             "n": int(ok.sum())}
        if code not in NON_CONC:
            r["load_kg_h"] = wm * float(q.mean()) / 1000.0
            r["load_kg_period"] = float(np.sum(v.values[ok] * w[ok])) / 1000.0
        worst = []
        exc_frac = []
        for lim in lim_by.get(code, []):
            vals = v[ok]
            ratios = vals.apply(lambda x: compliance_ratio(x, lim, spec.receiving_temp_c))
            if below_dl is not None and code in below_dl:
                # values reported at the detection limit are used as-is (conservative): they only exceed
                # if the detection limit itself is above the limit
                r["n_below_dl"] = int(below_dl[code].astype(bool)[ok].sum())
            worst.append(float(np.nanmax(ratios)))
            exc_frac.append(float((ratios > 1).mean()))
            r["limit"] = lim.limit_max if lim.limit_max is not None else lim.limit_min
            r["standard"] = lim.standard_name
        if worst:
            r["worst_ratio"] = max(worst)
            r["exceed_fraction"] = max(exc_frac)
        rows.append(r)
    tab = pd.DataFrame(rows)

    thermal = None
    if "temp_c" in d and spec.receiving_temp_c is not None:
        tf = float(np.average(d["temp_c"].astype(float), weights=np.where(w > 0, w, 1e-9)))
        thermal = thermal_load_kw(float(q.mean()), tf, spec.receiving_temp_c)
    reuse = volume * spec.recoverable_frac if spec.recoverable_frac is not None else None

    ratios_all = tab["worst_ratio"].dropna() if "worst_ratio" in tab else pd.Series(dtype=float)
    if len(ratios_all):
        worst_ratio, mean_ratio = float(ratios_all.max()), float(ratios_all.mean())
        status = "exceeded" if worst_ratio > 1 else ("warning" if worst_ratio >= warn_at else "compliant")
    else:
        worst_ratio = mean_ratio = float("nan")
        status = "no_limits"
    res = StreamResult(spec.code, spec.stream_type, len(d), hours, volume, float(q.mean()), tab,
                       thermal, reuse, worst_ratio, mean_ratio, status)
    res.diagnoses = diagnose_stream(res, spec, warn_at)
    return res


# --------------------------------------------------------------- diagnosis
_ACTIONS = {
    "tds_mg_l": ("High salinity", ["raise COC with better make-up treatment", "reuse in a salt-tolerant process", "RO + brine concentrator (ZLD)"],
                 "membrane/thermal concentration adds electricity or heat demand"),
    "conductivity_us_cm": ("High conductivity", ["raise COC with better make-up treatment", "blend with a low-salinity stream"], None),
    "chloride_mg_l": ("High chloride", ["limit chloride in make-up", "dilute only if permitted", "concentrate to ZLD"], None),
    "sulfate_mg_l": ("High sulfate", ["reduce acid dosing", "optimise demin regeneration acid usage"], None),
    "ph": ("pH outside range", ["neutralisation tank with automatic pH control", "equalise regeneration waste before discharge"],
           "neutralisation chemicals add cost and dissolved salts"),
    "oil_grease_mg_l": ("Oil and grease", ["API/CPI oil separator", "segregate the wash-water stream", "check seals and drains"], None),
    "cod_mg_l": ("Organic load", ["biological or advanced oxidation treatment", "check biocide / treatment-chemical overdose"], None),
    "bod_mg_l": ("Organic load", ["biological treatment (sanitary stream)"], None),
    "tss_mg_l": ("Suspended solids", ["sedimentation or filtration", "settling pond for PV / stormwater"], None),
    "phosphate_mg_l": ("Phosphate", ["optimise phosphate dosing", "switch to low-phosphorus inhibitor"], None),
    "ammonia_mg_l": ("Ammonia", ["optimise ammonia/amine dosing in the boiler cycle", "air stripping or ion exchange"], None),
    "residual_chlorine_mg_l": ("Residual oxidant", ["dechlorination (bisulfite) before discharge", "reduce oxidising biocide dose"], None),
    "temp_c": ("Thermal discharge", ["cooling pond / tower for the stream", "blend with cold stream", "recover heat"], "cooling adds water use (evaporation) or pumping"),
}
for _m in ("zn_mg_l", "cr_mg_l", "cu_mg_l", "fe_mg_l", "ni_mg_l", "pb_mg_l", "cd_mg_l"):
    _ACTIONS[_m] = ("Heavy metals", ["collect chemical-cleaning waste in a separate basin", "precipitation / filtration before discharge",
                                    "review corrosion in the cooling circuit"], None)


def diagnose_stream(res: StreamResult, spec: StreamSpec, warn_at: float) -> List[Dict]:
    out: List[Dict] = []
    if "worst_ratio" not in res.params:
        return out
    for _, r in res.params.dropna(subset=["worst_ratio"]).iterrows():
        if r["worst_ratio"] >= warn_at and r["param"] in _ACTIONS:
            title, acts, trade = _ACTIONS[r["param"]]
            out.append({"code": f"EF-{r['param']}", "param": r["param"], "cause": title,
                        "evidence": f"{r['param']} worst ratio {r['worst_ratio']:.2f} of limit"
                                    f" (flow-weighted mean {r['mean_fw']:.3g} {r['unit']}, exceed fraction {r['exceed_fraction']*100:.0f} %)",
                        "actions": acts, "tradeoff": trade, "exceeded": bool(r["worst_ratio"] > 1)})
    if res.reuse_potential_m3:
        out.append({"code": "EF-REUSE", "param": None, "cause": "Reuse potential",
                    "evidence": f"{res.reuse_potential_m3:,.0f} m3 over the period could be recovered after treatment",
                    "actions": ["treat and return to make-up / process / irrigation as permitted"], "tradeoff": "treatment energy and chemicals", "exceeded": False})
    return out


# -------------------------------------------------------------------- site
def site_summary(results: List[StreamResult], p_el_mwh_period: float) -> Dict[str, float]:
    """Total effluent, specific effluent and composite compliance index over several streams."""
    vol = sum(r.volume_m3 for r in results)
    worst = [r.worst_ratio for r in results if r.worst_ratio == r.worst_ratio]
    means = [r.mean_ratio for r in results if r.mean_ratio == r.mean_ratio]
    return {
        "total_volume_m3": vol,
        "specific_effluent_m3_mwh": vol / p_el_mwh_period if p_el_mwh_period > 0 else float("nan"),
        "ci_max": max(worst) if worst else float("nan"),
        "ci_mean": float(np.mean(means)) if means else float("nan"),
        "streams_exceeded": sum(1 for r in results if r.status == "exceeded"),
        "streams_warning": sum(1 for r in results if r.status == "warning"),
        "reuse_potential_m3": sum(r.reuse_potential_m3 or 0.0 for r in results),
    }


# ---------------------------------------------------- cooling-tower salt balance
def tower_blowdown(evap_m3_h: float, coc: float, drift_m3_h: float = 0.0) -> float:
    """Blowdown required to hold the cycles of concentration: B = E/(COC-1) - D."""
    if coc <= 1:
        raise ValueError("COC must be > 1")
    return max(evap_m3_h / (coc - 1.0) - drift_m3_h, 0.0)


def tower_makeup(evap_m3_h: float, coc: float, drift_m3_h: float = 0.0) -> float:
    return evap_m3_h + drift_m3_h + tower_blowdown(evap_m3_h, coc, drift_m3_h)


def coc_upgrade_effect(evap_m3_h: float, coc_from: float, coc_to: float, drift_m3_h: float = 0.0,
                       hours_per_year: float = 8000.0) -> Dict[str, float]:
    """Water and effluent saved by raising COC (limits: scaling/corrosion must be checked separately)."""
    b0, b1 = tower_blowdown(evap_m3_h, coc_from, drift_m3_h), tower_blowdown(evap_m3_h, coc_to, drift_m3_h)
    return {"blowdown_from_m3_h": b0, "blowdown_to_m3_h": b1, "makeup_saved_m3_h": b0 - b1,
            "effluent_saved_m3_yr": (b0 - b1) * hours_per_year, "makeup_saved_m3_yr": (b0 - b1) * hours_per_year,
            "blowdown_tds_factor": coc_to / coc_from}


def coc_consistency(tds_blowdown: float, tds_makeup: float, coc_reported: float, tol: float = 0.25) -> Dict[str, float]:
    """Check that measured blowdown TDS agrees with the reported COC (salt balance). tol = allowed relative gap."""
    coc_meas = tds_blowdown / tds_makeup if tds_makeup > 0 else float("nan")
    rel = abs(coc_meas - coc_reported) / coc_reported
    return {"coc_from_tds": coc_meas, "relative_gap": rel, "consistent": bool(rel <= tol)}

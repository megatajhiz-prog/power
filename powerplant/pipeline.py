"""Glue between data entry and analysis (SRS sections 3.1-3.3 and 9).

    ingest (manual / Excel / live)  ->  validate -> fill short gaps -> steady state -> module analysis

`run` analyses one data set; `run_periods` repeats it per day / month / year so that a multi-year
record becomes a trend table (degradation over time).  The analysis function is passed in, so every
unit module with the signature ``analyze(df, *args, **kwargs)`` works (GT, ST, CC, ...).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, List, Optional

import numpy as np
import pandas as pd

from .core import validation as V
from .ingest import detect_step
from .variables import required_names, variable_map

# column whose steadiness defines a steady window (HR: gas flow, because a recovery boiler has no power meter of its own)
DEFAULT_POWER_COL = {"GT": "p_el_kw", "ST": "p_el_kw", "CC": "p_gt_kw", "DG": "p_el_kw", "GE": "p_shaft_kw", "SE": "p_shaft_kw",
                     "HR": "gas_flow_kg_s", "PV": "p_ac_kw"}
DEFAULT_STEADY = {"PV": False}   # irradiance changes all day: a steady-state filter would discard nearly everything
MAX_STEADY_STEP_S = 900  # steady-state windows are meaningless for samples more than 15 min apart
_FREQ = {"day": "D", "month": "MS", "year": "YS"}


@dataclass
class PipelineResult:
    clean: pd.DataFrame
    quality: pd.DataFrame
    steady: Optional[pd.Series]
    mask: pd.Series
    result: Any
    report: Dict[str, Any] = field(default_factory=dict)


def result_summary(res: Any) -> Dict[str, float]:
    """Headline numbers of any module result (GT calls them `summary`, the others `indices`)."""
    return dict(getattr(res, "summary", None) or getattr(res, "indices", None) or {})


def result_n(res: Any) -> int:
    for k in ("n_used", "n_samples"):
        if hasattr(res, k):
            return int(getattr(res, k))
    return 0


def _dynamic_required(unit_type: str, df: pd.DataFrame) -> List[str]:
    vm = variable_map(unit_type)
    return [n for n in required_names(unit_type) if vm[n].category != "static" and n in df.columns]


def run(df: pd.DataFrame, unit_type: str, analyze: Callable[..., Any], *args, power_col: Optional[str] = None,
        steady: Optional[bool] = None, window: int = 30, cv_max: float = 0.01, min_load: float = 1.0,
        max_gap: int = 5, flatline_n: int = 60, **kwargs) -> PipelineResult:
    """Validate and analyse one data set. `steady=None` = automatic (on when the sampling step is <= 15 min)."""
    if not isinstance(df.index, pd.DatetimeIndex):
        raise TypeError("df needs a DatetimeIndex (use powerplant.ingest)")
    df = df.sort_index()
    rep: Dict[str, Any] = {"n_rows": len(df), "warnings": [], "unit_type": unit_type}
    step = detect_step(df.index)
    rep["step_seconds"] = step
    missing = [n for n in required_names(unit_type) if variable_map(unit_type)[n].category != "static" and n not in df.columns]
    rep["missing_required"] = missing

    q = V.validate(df, unit_type, flatline_n=flatline_n)
    clean, q = V.fill_short_gaps(df, q, max_gap=max_gap)
    rep["flagged_values"] = {c: int((q[c] != V.GOOD).sum()) for c in q.columns if (q[c] != V.GOOD).any()}
    rep["substituted"] = int((q == V.SUBST).sum().sum())

    pcol = power_col or DEFAULT_POWER_COL.get(unit_type)
    if steady is None and unit_type in DEFAULT_STEADY:
        steady = DEFAULT_STEADY[unit_type]
    use_steady = steady if steady is not None else (step is not None and step <= MAX_STEADY_STEP_S)
    st = None
    if use_steady:
        if pcol is None or pcol not in clean.columns:
            rep["warnings"].append(f"steady-state skipped: power column '{pcol}' missing")
        else:
            st = V.steady_state(clean[pcol].fillna(0), window=window, cv_max=cv_max, min_load=min_load)
    elif steady is None:
        rep["warnings"].append("steady-state not applied: sampling step above 15 min or unknown")
    rep["steady_applied"] = st is not None

    req = _dynamic_required(unit_type, clean)
    ok = V.usable(q, req) if req else pd.Series(True, index=clean.index)
    mask = ok & st if st is not None else ok
    rep["n_steady"] = int(st.sum()) if st is not None else None
    rep["n_usable"] = int(mask.sum())

    if missing:
        rep["warnings"].append("catalogue-required columns absent (the module decides whether it can still run): " + ", ".join(missing))
    result = None
    if mask.sum() == 0:
        rep["warnings"].append("analysis not run: no steady and valid samples")
    else:
        try:
            result = analyze(clean[mask], *args, **kwargs)
        except (ValueError, KeyError) as e:
            rep["warnings"].append(f"analysis failed: {e!r}")
    rep["n_used"] = (result_n(result) or int(mask.sum())) if result is not None else 0
    return PipelineResult(clean, q, st, mask, result, rep)


def run_periods(df: pd.DataFrame, unit_type: str, analyze: Callable[..., Any], *args, level: str = "month",
                min_samples: int = 30, with_gap: bool = True, with_uncertainty: bool = True, **kwargs) -> pd.DataFrame:
    """One analysis per day / month / year. Returns a table indexed by period start.

    Columns: n_rows, n_used, every key of result.summary, gap_* and u_* keys, and `note` for periods that
    could not be analysed (too few samples, no steady data, missing columns).
    """
    if level not in _FREQ:
        raise ValueError(f"level must be one of {tuple(_FREQ)}")
    rows = {}
    for ts, part in df.groupby(pd.Grouper(freq=_FREQ[level])):
        if part.empty:
            continue
        row: Dict[str, Any] = {"n_rows": len(part), "n_used": 0, "note": ""}
        if len(part) < min_samples:
            row["note"] = f"fewer than {min_samples} samples"
        else:
            r = run(part, unit_type, analyze, *args, **kwargs)
            row["n_used"] = r.report["n_used"]
            if r.result is None:
                row["note"] = "; ".join(r.report["warnings"])
            else:
                row.update(result_summary(r.result))
                if with_gap:
                    row.update({f"gap_{k}": v for k, v in getattr(r.result, "gap", {}).items()})
                if with_uncertainty:
                    row.update({f"u_{k}": v for k, v in getattr(r.result, "uncertainty", {}).items()})
        rows[ts] = row
    out = pd.DataFrame.from_dict(rows, orient="index")
    out.index.name = "period"
    return out

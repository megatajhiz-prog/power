"""Data validation, gap filling and steady-state detection (SRS section 3).

All functions work on pandas objects indexed by a DatetimeIndex.
Quality labels: good | suspect | bad | substituted.
"""
from __future__ import annotations

from typing import Dict, Iterable, Optional

import numpy as np
import pandas as pd

from ..variables import variable_map

GOOD, SUSPECT, BAD, SUBST = "good", "suspect", "bad", "substituted"


def range_check(df: pd.DataFrame, unit_type: str) -> pd.DataFrame:
    """Flag values outside the physical range of the catalogue as `bad`; missing stays NaN->`bad`."""
    vm = variable_map(unit_type)
    q = pd.DataFrame(GOOD, index=df.index, columns=df.columns)
    for col in df.columns:
        v = vm.get(col)
        s = df[col]
        q.loc[s.isna(), col] = BAD
        if v is None:
            continue
        if v.lo is not None:
            q.loc[s < v.lo, col] = BAD
        if v.hi is not None:
            q.loc[s > v.hi, col] = BAD
    return q


def mad_outliers(s: pd.Series, window: int = 21, k: float = 5.0) -> pd.Series:
    """True where a point deviates from the rolling median by more than k * 1.4826 * MAD."""
    med = s.rolling(window, center=True, min_periods=max(3, window // 3)).median()
    mad = (s - med).abs().rolling(window, center=True, min_periods=max(3, window // 3)).median()
    scale = 1.4826 * mad
    # a perfectly flat window has MAD = 0: use a small floor to avoid flagging noise-free steps
    floor = 1e-9 + 1e-4 * s.abs().median()
    return ((s - med).abs() > k * scale.clip(lower=floor)) & s.notna()


def flatline(s: pd.Series, n: int = 30, tol: float = 0.0) -> pd.Series:
    """True for samples inside a run of >= n identical (within tol) consecutive values (frozen sensor)."""
    change = (s.diff().abs() > tol) | s.diff().isna()
    run_id = change.cumsum()
    run_len = s.groupby(run_id).transform("size")
    return (run_len >= n) & s.notna()


def validate(df: pd.DataFrame, unit_type: str, outlier_window: int = 21, outlier_k: float = 5.0,
             flatline_n: int = 60, skip_flatline: Iterable[str] = ("igv_pct", "water_blowdown_m3_h")) -> pd.DataFrame:
    """Return a quality DataFrame (same shape as df)."""
    q = range_check(df, unit_type)
    skip = set(skip_flatline)
    for col in df.columns:
        good = q[col] == GOOD
        out = mad_outliers(df[col].where(good), outlier_window, outlier_k)
        q.loc[out, col] = SUSPECT
        # lab/static inputs are constant by nature; an offline machine legitimately reads exactly 0
        if col not in skip and not col.startswith(("rated_", "p_stc", "p_ac_rated", "gamma_", "fuel_lhv", "fuel_co2",
                                                  "fuel_carbon", "fuel_sulfur", "grid_ef", "panel_area", "hydrate_",
                                                  "dewpoint_", "sfc_ref", "gas_cp", "gas_gamma", "equivalent_op")):
            fl = flatline(df[col].where(good), flatline_n) & (df[col] != 0)
            q.loc[fl & (q[col] == GOOD), col] = SUSPECT
    return q


def fill_short_gaps(df: pd.DataFrame, q: pd.DataFrame, max_gap: int = 5) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Linear interpolation of gaps (bad/missing) up to max_gap samples; label them `substituted`.

    Longer gaps remain NaN with quality `bad`. `suspect` values are kept untouched.
    """
    out = df.copy()
    q2 = q.copy()
    for col in df.columns:
        bad = (q[col] == BAD) | df[col].isna()
        s = df[col].where(~bad)
        filled = s.interpolate(method="time" if isinstance(df.index, pd.DatetimeIndex) else "linear",
                               limit_area="inside")
        # fill only gaps whose WHOLE length is <= max_gap (pandas `limit` would fill the head of longer gaps)
        run_id = (~bad).cumsum()
        run_len = bad.groupby(run_id).transform("sum")
        newly = bad & filled.notna() & (run_len <= max_gap)
        out.loc[newly, col] = filled[newly]
        q2.loc[newly, col] = SUBST
        out.loc[bad & ~newly, col] = np.nan
    return out, q2


def usable(q: pd.DataFrame, cols: Optional[Iterable[str]] = None) -> pd.Series:
    """Rows where all (selected) columns are good or substituted."""
    sub = q if cols is None else q[list(cols)]
    return sub.isin([GOOD, SUBST]).all(axis=1)


def steady_state(power: pd.Series, window: int = 30, cv_max: float = 0.01, slope_max_frac_per_sample: float = 0.002,
                 min_load: float = 1.0, extra: Optional[Dict[str, tuple[pd.Series, float]]] = None) -> pd.Series:
    """Boolean mask of samples inside a steady window.

    A sample is steady when, over the trailing `window` samples:
      * coefficient of variation of power < cv_max,
      * |linear slope| of power / mean power < slope_max_frac_per_sample per sample,
      * mean power >= min_load (offline machine is not 'steady'),
      * and, for every entry in `extra` {name: (series, cv_max)}, that series is steady too.
    The mask is aligned to the window centre so that a window decides about its middle samples.
    """
    p = power.astype(float)
    roll = p.rolling(window, min_periods=window)
    mean = roll.mean()
    cv = roll.std() / mean.abs().replace(0, np.nan)

    x = np.arange(window, dtype=float)
    x -= x.mean()
    denom = (x ** 2).sum()
    slope = p.rolling(window, min_periods=window).apply(lambda v: float((x * (v - v.mean())).sum() / denom), raw=True)
    rel_slope = slope.abs() / mean.abs().replace(0, np.nan)

    ok = (cv < cv_max) & (rel_slope < slope_max_frac_per_sample) & (mean >= min_load)
    if extra:
        for _, (ser, cvm) in extra.items():
            r = ser.astype(float).rolling(window, min_periods=window)
            ok &= (r.std() / r.mean().abs().replace(0, np.nan)) < cvm
    ok = ok.fillna(False)
    # centre the decision: sample i is steady if the window ending at i + window//2 is steady
    return ok.shift(-(window // 2), fill_value=False).astype(bool)


def segments(mask: pd.Series) -> pd.DataFrame:
    """Contiguous True runs of a boolean series -> DataFrame(start, end, n)."""
    m = mask.astype(bool)
    grp = (m != m.shift()).cumsum()
    rows = []
    for _, g in m.groupby(grp):
        if g.iloc[0]:
            rows.append((g.index[0], g.index[-1], len(g)))
    return pd.DataFrame(rows, columns=["start", "end", "n"])

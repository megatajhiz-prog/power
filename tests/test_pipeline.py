import numpy as np
import pandas as pd
import pytest

from powerplant import ingest, pipeline
from powerplant.modules import gas_turbine as GT

REF = GT.GTReference(rated_power_iso_kw=120_000, design_hr_iso_kj_kwh=10_000, dp_inlet_ref_pa=800, dp_exhaust_ref_pa=1500)


def gt_frame(idx, degr_per_day=0.0, seed=1):
    rng = np.random.default_rng(seed)
    n = len(idx)
    curves = GT.CorrectionCurves.generic()
    hour = idx.hour.values + idx.minute.values / 60
    t = 25 + 8 * np.sin((hour - 9) / 24 * 2 * np.pi) + rng.normal(0, .1, n)
    load = np.full(n, .95)
    p = 120_000 * load * curves.f_power_t(t) * (1 + rng.normal(0, .0005, n))
    days = (idx - idx[0]).total_seconds().values / 86400
    hr = 10_300 * curves.f_hr_load(load) * curves.f_hr_t(t) * (1 + degr_per_day * days)
    lhv = 47_500.0
    return pd.DataFrame({
        "p_el_kw": p, "t_amb_c": t, "p_amb_kpa": 101.0 + rng.normal(0, .05, n), "rh_pct": 25 + rng.normal(0, .8, n),
        "air_flow_kg_s": 380 + rng.normal(0, 1.5, n), "fuel_lhv_kj_kg": lhv, "fuel_flow_kg_s": p * hr / 3600 / lhv,
        "dp_inlet_pa": 1500 + rng.normal(0, 5, n), "dp_exhaust_pa": 1600 + rng.normal(0, 5, n)}, index=idx)


def test_run_one_day_after_ingest():
    idx = pd.date_range("2026-07-15", periods=24 * 60, freq="1min")
    df = gt_frame(idx)
    df.iloc[300:303, 0] = np.nan          # short dropout, gets filled
    recs = df.reset_index(names="timestamp").to_dict("records")
    data, rep = ingest.from_records(recs, time_range=ingest.TimeRange(2026, 2026))
    r = pipeline.run(data, "GT", GT.analyze, REF, min_load=10_000)
    assert r.report["steady_applied"] and r.report["substituted"] >= 3
    assert r.result is not None and r.report["n_used"] > 1000
    assert 9_000 < r.result.summary["hr_corr_iso_kj_kwh"] < 12_000


def test_missing_required_column_is_reported_not_raised():
    idx = pd.date_range("2026-01-01", periods=200, freq="1min")
    df = gt_frame(idx).drop(columns=["fuel_flow_kg_s"])
    r = pipeline.run(df, "GT", GT.analyze, REF, min_load=10_000)
    assert r.result is None and "fuel_flow_kg_s" in r.report["missing_required"]
    assert any("analysis failed" in w for w in r.report["warnings"])


def test_coarse_sampling_skips_steady_state():
    idx = pd.date_range("2026-01-01", periods=48, freq="1h")
    r = pipeline.run(gt_frame(idx), "GT", GT.analyze, REF)
    assert not r.report["steady_applied"] and r.result is not None
    assert any("steady-state not applied" in w for w in r.report["warnings"])


def test_periods_show_degradation_trend():
    idx = pd.date_range("2025-01-01", "2025-06-30 23:00", freq="1h")
    df = gt_frame(idx, degr_per_day=0.0002)         # about 3.6 % heat-rate growth over the half year
    t = pipeline.run_periods(df, "GT", GT.analyze, REF, level="month")
    assert len(t) == 6 and (t["n_used"] > 600).all()
    hr = t["hr_corr_iso_kj_kwh"]
    assert hr.is_monotonic_increasing and hr.iloc[-1] / hr.iloc[0] > 1.02
    assert "gap_fuel_controllable_gj_yr" in t.columns and "u_hr_u95_kj_kwh" in t.columns


def test_short_period_gets_note_and_bad_level():
    idx = pd.date_range("2025-01-01", periods=60, freq="1h")
    t = pipeline.run_periods(gt_frame(idx), "GT", GT.analyze, REF, level="year", min_samples=100)
    assert t["note"].iloc[0].startswith("fewer than")
    with pytest.raises(ValueError):
        pipeline.run_periods(gt_frame(idx), "GT", GT.analyze, REF, level="week")

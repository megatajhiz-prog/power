import numpy as np
import pandas as pd
import pytest

from powerplant.core import thermo, units, validation as V
from powerplant.variables import CATALOG, EFFLUENT_PARAMS, check_catalog, required_names


def test_catalog_consistent():
    check_catalog()
    assert "p_el_kw" in required_names("GT")
    # emission inputs reach all combustion units, PV gets the grid factor
    for ut in ("GT", "ST", "CC", "DG", "HR"):
        assert any(v.name == "nox_ppm" for v in CATALOG[ut])
    assert any(v.name == "grid_ef_kg_kwh" for v in CATALOG["PV"])
    assert len({p.code for p in EFFLUENT_PARAMS}) == len(EFFLUENT_PARAMS)


def test_unit_conversions():
    assert units.convert(1.0, "MW") == 1000.0
    assert units.convert(300.0, "K") == pytest.approx(26.85)
    assert units.convert(59.0, "degF") == pytest.approx(15.0)
    assert units.convert(1.0, "barg") == pytest.approx(201.325)        # 100 + 101.325
    assert units.convert(1.0, "barg", p_atm_kpa=90.0) == pytest.approx(190.0)
    assert units.convert(36.0, "t/h") == pytest.approx(10.0)
    with pytest.raises(units.UnitError):
        units.convert(1.0, "furlong")


def test_air_properties():
    assert thermo.AIR.cp(25.0) == pytest.approx(1.005, abs=0.01)
    assert thermo.AIR.cp(727.0) == pytest.approx(1.141, abs=0.02)
    assert thermo.AIR.gamma(25.0) == pytest.approx(1.40, abs=0.01)
    assert thermo.AIR.molar_mass == pytest.approx(28.96, abs=0.1)
    with pytest.raises(ValueError):
        thermo.Gas({"N2": 0.5, "O2": 0.2})


def test_compressor_efficiency_roundtrip():
    g, t1, pr, eta = thermo.AIR, 15.0, 15.0, 0.88
    t2s = g.t_isentropic(t1, pr)
    t2 = t1 + (g.h(t2s) - g.h(t1)) / eta * 1.0 / g.cp((t1 + t2s) / 2) * 0  # placeholder, replaced below
    # build T2 from the enthalpy definition: h2 = h1 + (h2s - h1)/eta
    h2 = g.h(t1) + (g.h(t2s) - g.h(t1)) / eta
    from scipy.optimize import brentq
    t2 = brentq(lambda t: g.h(t) - h2, 0, 900)
    got = thermo.compressor_efficiency(t1, t2, 101.325, 101.325 * pr)
    assert got == pytest.approx(eta, abs=1e-6)
    assert 380 < t2 < 480                                     # plausible discharge temperature
    with pytest.raises(ValueError):
        thermo.compressor_efficiency(15, 100, 101, 100)


def test_expander_efficiency_roundtrip():
    g = thermo.EXHAUST
    t_in, pr, eta = 1200.0, 15.0, 0.90
    t_s = g.t_isentropic(t_in, 1 / pr)
    h_out = g.h(t_in) - eta * (g.h(t_in) - g.h(t_s))
    from scipy.optimize import brentq
    t_out = brentq(lambda t: g.h(t) - h_out, -100, 1500)
    assert thermo.expander_efficiency(t_in, t_out, 1500, 100, g) == pytest.approx(eta, abs=1e-6)


def test_wet_bulb():
    assert thermo.wet_bulb_c(20.0, 50.0) == pytest.approx(13.7, abs=0.7)
    assert thermo.wet_bulb_c(35.0, 100.0 - 1) < 35.0
    assert thermo.wet_bulb_c(30.0, 20.0) < thermo.wet_bulb_c(30.0, 80.0)


# ------------------------------------------------------------------ validation
def _idx(n):
    return pd.date_range("2026-01-01", periods=n, freq="1min")


def test_range_and_outlier_flags():
    n = 100
    df = pd.DataFrame({"t_amb_c": np.full(n, 20.0) + np.random.default_rng(1).normal(0, 0.05, n)}, index=_idx(n))
    df.iloc[10, 0] = 400.0           # outside physical range
    df.iloc[40, 0] = 29.0            # statistical outlier (within range)
    df.iloc[60, 0] = np.nan
    q = V.validate(df, "GT", flatline_n=1000)
    assert q.iloc[10, 0] == V.BAD
    assert q.iloc[40, 0] == V.SUSPECT
    assert q.iloc[60, 0] == V.BAD
    assert q.iloc[0, 0] == V.GOOD


def test_fill_short_gaps_only():
    n = 60
    df = pd.DataFrame({"t_amb_c": np.linspace(10, 20, n)}, index=_idx(n))
    q = pd.DataFrame(V.GOOD, index=df.index, columns=df.columns)
    df.iloc[10:13, 0] = np.nan       # 3-sample gap -> filled
    df.iloc[30:40, 0] = np.nan       # 10-sample gap -> stays bad
    q = V.range_check(df, "GT")
    out, q2 = V.fill_short_gaps(df, q, max_gap=5)
    assert (q2.iloc[10:13, 0] == V.SUBST).all()
    assert out.iloc[11, 0] == pytest.approx(np.linspace(10, 20, n)[11], abs=1e-6)
    assert out.iloc[30:40, 0].isna().all() and (q2.iloc[30:40, 0] == V.BAD).all()


def test_flatline_marks_frozen_sensor():
    s = pd.Series(np.r_[np.random.default_rng(0).normal(100, 1, 50), np.full(40, 77.7), np.random.default_rng(1).normal(100, 1, 20)])
    fl = V.flatline(s, 30)
    assert fl.iloc[60:85].all() and not fl.iloc[:40].any()


def test_steady_state_detection():
    rng = np.random.default_rng(3)
    p = np.r_[np.full(120, 100.0), np.linspace(100, 60, 40), np.full(120, 60.0)] + rng.normal(0, 0.2, 280)
    s = pd.Series(p, index=_idx(280))
    m = V.steady_state(s, window=30, cv_max=0.01, slope_max_frac_per_sample=0.001)
    assert m.iloc[40:90].all()                 # first plateau
    assert not m.iloc[125:155].any()           # ramp
    assert m.iloc[200:260].all()               # second plateau
    seg = V.segments(m)
    assert len(seg) == 2
    off = V.steady_state(pd.Series(np.zeros(100), index=_idx(100)), window=30)
    assert not off.any()                       # an offline unit is not 'steady'


def test_offline_zero_and_lab_values_are_not_frozen_sensors():
    n = 200
    rng = np.random.default_rng(5)
    df = pd.DataFrame({"p_el_kw": np.r_[np.zeros(120), 90_000 + rng.normal(0, 50, 80)],
                       "fuel_carbon_mass_frac": 0.75, "p_amb_kpa": 101.0}, index=_idx(n))
    q = V.validate(df, "GT", flatline_n=60)
    assert (q["p_el_kw"].iloc[:120] == V.GOOD).all()              # offline zeros are legitimate
    assert (q["fuel_carbon_mass_frac"] == V.GOOD).all()           # lab value
    assert (q["p_amb_kpa"] == V.SUSPECT).all()                    # a live sensor that never moves IS suspect

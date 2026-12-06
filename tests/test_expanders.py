import pandas as pd
import pytest
from scipy.optimize import brentq

from powerplant.core import steam as W
from powerplant.core import thermo
from powerplant.modules import expanders as EX
from powerplant.modules.common import Prices

AIR = thermo.AIR


def frame(row, n=20):
    return pd.DataFrame([row] * n, index=pd.date_range("2026-07-01", periods=n, freq="1min"))


def ge_row(eta=0.80, mech=0.97, m=10.0, t_in=60.0, p_in=1000.0, p_out=300.0, **extra):
    t2s = AIR.t_isentropic(t_in, p_out / p_in)
    h_out = AIR.h(t_in) - eta * (AIR.h(t_in) - AIR.h(t2s))
    t_out = brentq(lambda t: AIR.h(t) - h_out, -150, 500)
    row = {"t_amb_c": 25.0, "p_amb_kpa": 101.3, "flow_kg_s": m, "p_in_kpa": p_in, "t_in_c": t_in, "p_out_kpa": p_out,
           "t_out_c": t_out, "p_shaft_kw": m * (AIR.h(t_in) - h_out) * mech}
    row.update(extra)
    return row


def se_row(eta=0.70, mech=0.97, m=5.0, t_in=300.0, p_in=1000.0, p_out=200.0, with_tout=True, **extra):
    h_in = W.h_pt(p_in, t_in)
    h_s, _ = W.isentropic_h(p_in, t_in, p_out)
    h_out = h_in - eta * (h_in - h_s)
    row = {"steam_flow_kg_s": m, "p_in_kpa": p_in, "t_in_c": t_in, "p_out_kpa": p_out, "p_shaft_kw": m * (h_in - h_out) * mech}
    if with_tout:
        row["t_out_c"] = brentq(lambda t: W.h_pt(p_out, t) - h_out, W.tsat_c(p_out) + 0.6, 600)
    row.update(extra)
    return row


def test_ge_recovers_efficiency_and_power_balance():
    r = EX.analyze_ge(frame(ge_row(eta=0.80)), EX.ExpanderReference(eta_is_ref=0.80))
    assert r.indices["eta_is"] == pytest.approx(0.80, abs=1e-6)
    assert r.indices["mech_eff"] == pytest.approx(0.97, abs=1e-6)
    assert r.indices["eta_overall"] == pytest.approx(0.80 * 0.97, abs=1e-6)
    assert r.gap["p_gap_kw"] == 0
    assert not r.diagnoses
    assert r.kind == "GE"


def test_ge_constant_property_model_when_cp_gamma_given():
    row = ge_row(eta=0.80)
    row.update({"gas_cp_kj_kg_k": 1.005, "gas_gamma": 1.4})
    r = EX.analyze_ge(frame(row), EX.ExpanderReference(eta_is_ref=0.80))
    assert 0.78 < r.indices["eta_is"] < 0.82                # same physics, slightly different property model


def test_ge_degraded_machine_is_costed():
    pr = Prices(electricity_per_kwh=0.05, annual_hours=6000)
    r = EX.analyze_ge(frame(ge_row(eta=0.70)), EX.ExpanderReference(eta_is_ref=0.80), pr)
    assert r.gap["eta_is_shortfall"] == pytest.approx(0.10, abs=1e-6)
    expected = 0.10 * 10.0 * r.indices["dh_s_kj_kg"] * 0.97
    assert r.gap["p_gap_kw"] == pytest.approx(expected, rel=1e-6)
    assert r.gap["value_gap_yr"] == pytest.approx(r.gap["p_gap_kw"] * 6000 * 0.05)
    assert any(d["code"] == "EX-E01" for d in r.diagnoses)


def test_ge_hydrate_margin_and_balance_flag():
    r = EX.analyze_ge(frame(ge_row(t_in=20.0, hydrate_temp_c=5.0)), EX.ExpanderReference(eta_is_ref=0.80))
    h = [d for d in r.diagnoses if d["code"] == "EX-H01"]
    assert h and h[0]["controllable"] is False
    assert r.indices["hydrate_margin_c"] < 5.0
    bad = ge_row()
    bad["p_shaft_kw"] *= 0.8                                   # shaft reads low: meter problem, not blade problem
    r2 = EX.analyze_ge(frame(bad), EX.ExpanderReference(eta_is_ref=0.80))
    assert any(d["code"] == "EX-B01" for d in r2.diagnoses)
    assert r2.indices["eta_is"] == pytest.approx(0.80, abs=1e-6)


def test_se_recovers_efficiency_from_outlet_temperature():
    r = EX.analyze_se(frame(se_row(eta=0.70)), EX.ExpanderReference(eta_is_ref=0.70))
    assert r.indices["eta_is"] == pytest.approx(0.70, abs=1e-6)
    assert r.indices["mech_eff"] == pytest.approx(0.97, abs=1e-6)
    assert r.indices["outlet_from_temperature"] == 1.0
    assert not r.diagnoses


def test_se_shaft_route_matches_when_outlet_temperature_missing():
    r = EX.analyze_se(frame(se_row(eta=0.70, with_tout=False)), EX.ExpanderReference(eta_is_ref=0.70, eta_mech=0.97))
    assert r.indices["outlet_from_temperature"] == 0.0
    assert r.indices["eta_is"] == pytest.approx(0.70, abs=1e-6)


def test_se_wet_exhaust_prv_and_makeup():
    row = se_row(eta=0.80, t_in=200.0, p_in=1500.0, p_out=50.0, with_tout=False, prv_flow_kg_s=1.0, water_makeup_m3_h=0.9)
    r = EX.analyze_se(frame(row), EX.ExpanderReference(eta_is_ref=0.80, eta_mech=0.97, x_min=0.97))
    assert r.indices["outlet_quality"] < 0.97
    codes = {d["code"] for d in r.diagnoses}
    assert {"EX-M01", "EX-P01"} <= codes
    assert r.indices["prv_power_potential_kw"] == pytest.approx(1.0 * r.indices["dh_s_kj_kg"] * 0.80 * 0.97)
    assert r.indices["prv_flow_frac"] == pytest.approx(1.0 / 6.0)
    assert r.indices["makeup_pct_of_steam"] == pytest.approx(0.9 * 1000 / 3600 / 5.0 * 100)


def test_se_degraded_and_uncertainty():
    r = EX.analyze_se(frame(se_row(eta=0.55)), EX.ExpanderReference(eta_is_ref=0.70))
    assert r.gap["eta_is_shortfall"] == pytest.approx(0.15, abs=1e-6)
    assert 0 < r.uncertainty["eta_is_u95"] < 0.15
    assert any(d["code"] == "EX-E01" for d in r.diagnoses)


def test_input_checks():
    ref = EX.ExpanderReference(eta_is_ref=0.8)
    with pytest.raises(KeyError):
        EX.analyze_ge(frame(ge_row()).drop(columns=["t_out_c"]), ref)
    with pytest.raises(KeyError):
        EX.analyze_se(frame(se_row()).drop(columns=["p_shaft_kw"]), ref)
    with pytest.raises(ValueError):
        EX.analyze_ge(frame(ge_row()).assign(p_in_kpa=300.0), ref)

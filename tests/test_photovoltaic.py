import numpy as np
import pandas as pd
import pytest

from powerplant.modules import photovoltaic as PV
from powerplant.modules.common import Prices

P_STC, P_RATED, GAMMA, PR = 1000.0, 700.0, -0.35, 0.88


def day(factor=1.0, soil=None, avail=None, t_extra=0.0, with_tmod=True, dc_eff=None, **extra):
    idx = pd.date_range("2026-07-01 06:00", "2026-07-01 18:00", freq="5min")
    hrs = np.linspace(0, np.pi, len(idx))
    g = 1000.0 * np.sin(hrs)
    ta = 30.0 + 0 * g
    t_noct = ta + g * 25.0 / 800.0
    t_mod = t_noct + t_extra
    tf = 1 + GAMMA / 100 * (t_mod - 25.0)
    p_free = P_STC * g / 1000.0 * tf * PR
    p_ac = np.minimum(p_free * factor, P_RATED)
    df = pd.DataFrame({"g_poa_w_m2": g, "t_amb_c": ta, "p_ac_kw": p_ac, "p_stc_kwp": P_STC, "p_ac_rated_kw": P_RATED}, index=idx)
    if with_tmod:
        df["t_mod_c"] = t_mod
    if soil is not None:
        df["soiling_ratio"] = soil
    if avail is not None:
        df["availability_pct"] = avail
    if dc_eff is not None:
        df["p_dc_kw"] = p_ac / dc_eff
    for k, v in extra.items():
        df[k] = v
    return df


def test_healthy_plant_matches_reference():
    r = PV.analyze(day(), PV.PVReference(pr_ref_tc=PR))
    assert r.indices["pr_tc"] == pytest.approx(PR, abs=1e-9)
    assert r.losses["shortfall_kwh"] == pytest.approx(0, abs=1e-6)
    assert r.losses["unexplained_kwh"] == pytest.approx(0, abs=1e-6)
    assert not [d for d in r.diagnoses if d["code"] in ("PV-P01", "PV-S01", "PV-A01", "PV-U01", "PV-I01", "PV-T01")]
    assert r.indices["pr"] < r.indices["pr_tc"]                 # hot modules: plain PR is below the corrected PR
    assert r.indices["dc_ac_ratio"] == pytest.approx(1000.0 / 700.0)
    assert r.correction_source == "generic"


def test_clipping_is_reported_not_blamed():
    r = PV.analyze(day(), PV.PVReference(pr_ref_tc=PR))
    assert r.losses["clipping_kwh"] > 0
    assert r.losses["clipping_frac_of_potential"] > 0.02
    c = [d for d in r.diagnoses if d["code"] == "PV-C01"]
    assert c and c[0]["controllable"] is False


def test_soiling_is_found_and_attributed():
    r = PV.analyze(day(factor=0.92, soil=0.92), PV.PVReference(pr_ref_tc=PR),
                   Prices(electricity_per_kwh=0.1))
    assert r.losses["unexplained_kwh"] == pytest.approx(0, abs=1e-6)
    assert r.losses["soiling_kwh"] == pytest.approx(r.losses["shortfall_kwh"], rel=1e-9)
    assert 0.05 < r.losses["soiling_frac"] < 0.09               # clipped peak hours lose less than 8 %
    codes = {d["code"] for d in r.diagnoses}
    assert {"PV-S01", "PV-P01"} <= codes
    assert "PV-U01" not in codes


def test_availability_and_unexplained_split():
    r = PV.analyze(day(factor=0.90, avail=90.0), PV.PVReference(pr_ref_tc=PR))
    assert r.losses["availability_frac"] > 0.05
    assert "PV-A01" in {d["code"] for d in r.diagnoses}
    r2 = PV.analyze(day(factor=0.90), PV.PVReference(pr_ref_tc=PR))   # nothing measured explains it
    assert r2.losses["unexplained_frac"] > 0.03
    assert "PV-U01" in {d["code"] for d in r2.diagnoses}


def test_inverter_efficiency_and_module_temperature():
    r = PV.analyze(day(dc_eff=0.93), PV.PVReference(pr_ref_tc=PR))
    assert r.indices["inverter_eff"] == pytest.approx(0.93)
    assert "PV-I01" in {d["code"] for d in r.diagnoses}
    hot = PV.analyze(day(t_extra=12.0), PV.PVReference(pr_ref_tc=PR))
    assert hot.indices["t_mod_excess_c"] == pytest.approx(12.0)
    t = [d for d in hot.diagnoses if d["code"] == "PV-T01"]
    assert t and t[0]["controllable"] is False


def test_missing_module_temperature_uses_noct_model():
    r = PV.analyze(day(with_tmod=False), PV.PVReference(pr_ref_tc=PR))
    assert any("NOCT model used" in a for a in r.assumptions)
    assert r.indices["pr_tc"] == pytest.approx(PR, abs=1e-9)
    assert "t_mod_excess_c" not in r.indices


def test_water_co2_annual_value_and_uncertainty():
    df = day(factor=0.92, soil=0.92, water_wash_m3=0.0, grid_ef_kg_kwh=0.5, panel_area_m2=5000.0)
    df.iloc[0, df.columns.get_loc("water_wash_m3")] = 20.0
    r = PV.analyze(df, PV.PVReference(pr_ref_tc=PR, annual_poa_kwh_m2=1800.0), Prices(electricity_per_kwh=0.1))
    assert r.indices["wash_water_m3"] == pytest.approx(20.0)
    assert r.indices["wash_water_l_m2"] == pytest.approx(4.0)
    assert r.indices["wash_water_m3_mwh"] == pytest.approx(20.0 / (r.indices["e_ac_total_kwh"] / 1000.0))
    assert r.indices["avoided_co2_t"] == pytest.approx(r.indices["e_ac_total_kwh"] * 0.5 / 1000.0)
    assert r.gap["annual_lost_kwh"] == pytest.approx(r.losses["shortfall_frac"] * r.gap["annual_expected_kwh"])
    assert r.gap["annual_lost_value"] == pytest.approx(r.gap["annual_lost_kwh"] * 0.1)
    assert 0 < r.uncertainty["pr_u95"] < 0.15


def test_input_checks():
    with pytest.raises(KeyError):
        PV.analyze(day().drop(columns=["p_ac_kw"]))
    night = day()
    night["g_poa_w_m2"] = 50.0
    with pytest.raises(ValueError):
        PV.analyze(night)
    with pytest.raises(ValueError):
        PV.analyze(day().reset_index(drop=True))

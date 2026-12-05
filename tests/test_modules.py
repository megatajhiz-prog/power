import math

import numpy as np
import pandas as pd
import pytest

from powerplant.core import thermo
from powerplant.modules import effluent as EF
from powerplant.modules import emissions as EM
from powerplant.modules import gas_turbine as GT


def idx(n, freq="1min"):
    return pd.date_range("2026-07-01", periods=n, freq=freq)


# ------------------------------------------------------------------ gas turbine
def gt_frame(n=60, t_amb=15.0, p_amb=101.325, load=1.0, rated=100_000.0, hr=10_000.0, dp_in=800.0,
             dp_ex=1500.0, degr=1.0, rh=40.0):
    """Synthetic GT data generated from the same generic curves (+ a degradation multiplier on heat rate)."""
    c = GT.CorrectionCurves.generic()
    f_p = float(c.f_power_t(t_amb)) * (p_amb / 101.325)
    p = rated * load * f_p
    hr_site = hr * float(c.f_hr_load(load)) * float(c.f_hr_t(t_amb)) * degr
    lhv = 47_000.0
    m_f = p * hr_site / 3600.0 / lhv
    return pd.DataFrame({
        "p_el_kw": p, "fuel_flow_kg_s": m_f, "fuel_lhv_kj_kg": lhv, "t_amb_c": t_amb, "p_amb_kpa": p_amb,
        "dp_inlet_pa": dp_in, "dp_exhaust_pa": dp_ex, "rh_pct": rh, "air_flow_kg_s": 400.0,
    }, index=idx(n))


def ref(**k):
    base = dict(rated_power_iso_kw=100_000.0, design_hr_iso_kj_kwh=10_000.0)
    base.update(k)
    return GT.GTReference(**base)


def test_healthy_gt_has_no_gap():
    r = GT.analyze(gt_frame(), ref())
    assert r.summary["hr_corr_iso_kj_kwh"] == pytest.approx(10_000.0, rel=1e-6)
    assert r.summary["p_corr_iso_kw"] == pytest.approx(100_000.0, rel=1e-6)
    assert abs(r.gap["hr_gap_degradation_kj_kwh"]) < 1e-3
    assert r.gap["fuel_excess_gj_yr"] == pytest.approx(0, abs=1e-3)
    assert r.correction_source == "generic"


def test_hot_day_is_corrected_not_blamed():
    """A 35 degC day lowers power and raises heat rate, but corrected values stay at design."""
    raw = gt_frame(t_amb=35.0)
    r = GT.analyze(raw, ref())
    assert r.summary["p_el_kw"] < 90_000                       # raw power really dropped
    assert r.summary["hr_corr_iso_kj_kwh"] == pytest.approx(10_000.0, rel=1e-6)
    assert r.gap["hr_gap_degradation_kj_kwh"] == pytest.approx(0, abs=1e-3)
    assert r.gap["p_gap_total_kw"] == pytest.approx(0, abs=1e-3)   # ISO-basis gap: the heat-driven derating is not a defect
    assert r.summary["load_frac"] == pytest.approx(1.0)            # base load at site capability, not part load


def test_degradation_is_detected_and_costed():
    r = GT.analyze(gt_frame(degr=1.03), ref(), GT.Prices(fuel_per_gj=2.0, annual_hours=8000))
    assert r.gap["hr_gap_degradation_kj_kwh"] == pytest.approx(300.0, rel=1e-6)
    expected_gj = 300.0 * 100_000.0 * 8000 / 1e6                # 3% excess over 800 GWh = 240000 GJ
    assert r.gap["fuel_excess_gj_yr"] == pytest.approx(expected_gj, rel=1e-6)
    assert r.gap["fuel_excess_cost_yr"] == pytest.approx(2 * expected_gj, rel=1e-6)
    assert r.gap["co2_excess_t_yr"] == pytest.approx(expected_gj * 56.1 / 1000, rel=1e-6)
    assert any(d["code"] == "GT-D01" for d in r.diagnoses)      # 300 kJ/kWh >> uncertainty


def test_dirty_filter_is_controllable_power_loss():
    r = GT.analyze(gt_frame(dp_in=2000.0), ref(dp_inlet_ref_pa=800.0))
    assert r.gap["p_gap_dp_kw"] > 0
    assert r.gap["hr_gap_dp_kj_kwh"] > 0
    assert any(d["code"] == "GT-F01" for d in r.diagnoses)


def test_part_load_reference_is_load_dependent():
    r = GT.analyze(gt_frame(load=0.5), ref())
    assert r.gap["hr_ref_design_kj_kwh"] == pytest.approx(10_000.0 * 1.20, rel=1e-6)
    assert r.gap["hr_gap_degradation_kj_kwh"] == pytest.approx(0, abs=1e-3)   # part-load penalty is not 'degradation'
    assert any(d["code"] == "GT-L01" for d in r.diagnoses)


def test_baseline_splits_inherent_from_recoverable():
    r = GT.analyze(gt_frame(degr=1.03), ref(baseline_hr_iso_kj_kwh=10_150.0))
    assert r.gap["hr_gap_inherent_kj_kwh"] == pytest.approx(150.0)
    assert r.gap["hr_gap_recoverable_kj_kwh"] == pytest.approx(150.0, rel=1e-6)


def test_compressor_fouling_diagnosis():
    df = gt_frame()
    pa = df["p_amb_kpa"] - df["dp_inlet_pa"] / 1000
    eta, pr = 0.84, 15.0
    g, t1 = thermo.AIR, df["t_amb_c"].iloc[0]
    t2s = g.t_isentropic(t1, pr)
    from scipy.optimize import brentq
    h2 = g.h(t1) + (g.h(t2s) - g.h(t1)) / eta
    t2 = brentq(lambda t: g.h(t) - h2, 0, 900)
    df["p_comp_out_kpa"] = pa * pr
    df["t_comp_out_c"] = t2
    r = GT.analyze(df, ref(eta_comp_ref=0.88))
    assert r.summary["eta_comp"] == pytest.approx(0.84, abs=1e-4)
    assert any(d["code"] == "GT-C01" for d in r.diagnoses)


def test_inlet_cooling_water_vs_power():
    ev = GT.evaluate_inlet_cooling(38.0, 20.0, 400.0, 85_000.0, ref(), GT.Prices(electricity_per_kwh=0.05, water_per_m3=0.5))
    assert ev["t_inlet_new_c"] < 38.0 and ev["t_inlet_new_c"] > ev["t_wb_c"]
    assert ev["power_gain_kw"] > 0 and ev["water_m3_yr"] > 0
    # sanity: ~0.5-2 m3 of water per MWh gained is the plausible order of magnitude
    assert 0.1 < ev["water_m3_per_mwh_gained"] < 5
    humid = GT.evaluate_inlet_cooling(38.0, 90.0, 400.0, 85_000.0, ref(), GT.Prices())
    assert humid["power_gain_kw"] < ev["power_gain_kw"]         # humid air cools less


def test_gt_uncertainty_and_input_checks():
    r = GT.analyze(gt_frame(), ref())
    assert 0 < r.uncertainty["rel_u95"] < 0.05
    bad = gt_frame().drop(columns=["t_amb_c"])
    with pytest.raises((KeyError, ValueError)):
        GT.analyze(bad, ref())
    with pytest.raises(ValueError):
        GT.CorrectionCurves.from_oem([10, 5], [1, 1], [1, 1])


# -------------------------------------------------------------------- emissions
def em_frame(nox=40.0, co=10.0, o2=14.0, flow=800_000.0, p=100_000.0, n=30):
    return pd.DataFrame({"nox_ppm": nox, "co_ppm": co, "o2_stack_pct": o2, "stack_flow_nm3_h": flow,
                         "p_el_kw": p, "fuel_flow_kg_s": 5.6, "fuel_lhv_kj_kg": 48_000.0,
                         "fuel_carbon_mass_frac": 0.75}, index=idx(n))


def test_unit_conversions_emissions():
    assert EM.ppm_to_mg_nm3(1.0, "NOx") == pytest.approx(46.006 / 22.414)
    assert EM.o2_correct(100.0, 15.0, 15.0) == pytest.approx(100.0)
    assert EM.o2_correct(100.0, 16.0, 15.0) == pytest.approx(100.0 * 5.9 / 4.9)
    with pytest.raises(ValueError):
        EM.o2_correct(100.0, 21.0, 15.0)
    assert EM.wet_to_dry(90.0, 0.1) == pytest.approx(100.0)


def test_emission_mass_and_specific():
    r = EM.analyze(em_frame(), [], ref_o2_pct=15.0)
    nox = r.table.set_index("species").loc["NOx"]
    mg = 40.0 * 46.006 / 22.414
    assert nox["conc_meas_mg_nm3"] == pytest.approx(mg)
    assert nox["mass_kg_h"] == pytest.approx(mg * 800_000 / 1e6)            # ~66 kg/h
    assert nox["specific_g_kwh"] == pytest.approx(nox["mass_kg_h"] * 1000 / 100_000)
    assert nox["conc_ref_mg_nm3"] == pytest.approx(mg * 5.9 / 6.9)           # O2 14 % -> 15 % reference


def test_co2_from_carbon_balance():
    r = EM.analyze(em_frame(), [], ref_o2_pct=15.0)
    co2 = r.table.set_index("species").loc["CO2"]
    kg_h = 5.6 * 3600 * 0.75 * 44.0095 / 12.011
    assert co2["mass_kg_h"] == pytest.approx(kg_h)
    assert r.co2_intensity_kg_mwh == pytest.approx(kg_h / 100.0)             # kg per MWh
    assert 300 < r.co2_intensity_kg_mwh < 700                                # plausible for a GT
    assert any("CO2-equivalent" in n for n in r.notes)                      # no GWP supplied -> not guessed


def test_gwp_is_user_supplied():
    d = em_frame()
    d["fugitive_ch4_kg_h"] = 10.0
    r = EM.analyze(d, [], ref_o2_pct=15.0, gwp={"CH4": 28.0})
    co2 = r.table.set_index("species").loc["CO2", "mass_kg_h"]
    assert r.co2eq_intensity_kg_mwh == pytest.approx((co2 + 28 * 10.0) / 100.0)
    assert any(x["code"] == "EM-M01" for x in r.diagnoses)


def test_compliance_uses_reference_o2_and_user_limit():
    lim = [EM.EmissionLimit("NOx", 100.0, "mg/Nm3", ref_o2_pct=15.0, standard_name="TEST-LIMIT")]
    r = EM.analyze(em_frame(nox=40.0), lim, ref_o2_pct=15.0)
    row = r.table.set_index("species").loc["NOx"]
    expected = (40.0 * 46.006 / 22.414) * 5.9 / 6.9 / 100.0
    assert row["compliance_ratio"] == pytest.approx(expected)
    assert row["compliance_ratio"] < 1
    assert row["standard"] == "TEST-LIMIT"
    r2 = EM.analyze(em_frame(nox=80.0), lim, ref_o2_pct=15.0)
    assert r2.table.set_index("species").loc["NOx", "compliance_ratio"] > 1
    assert any(x["code"] == "EM-N01" and "limit" in x["cause"] for x in r2.diagnoses)


def test_fuel_based_flow_estimate_is_reasonable():
    # 5.6 kg/s * 48 MJ/kg = 269 MW fuel = 968 GJ/h LHV; x1.108 (HHV) x ~218 Nm3/GJ = 234 000 Nm3/h at 0 % O2,
    # scaled by 20.9/(20.9-14) = 3.03  ->  ~ 7.1e5 Nm3/h (checked by hand against CH4 stoichiometry)
    v = float(EM.stack_flow_from_fuel(5.6, 48_000.0, 14.0))
    assert v == pytest.approx(7.07e5, rel=0.01)
    d = em_frame().drop(columns=["stack_flow_nm3_h"])
    r = EM.analyze(d, [], ref_o2_pct=15.0)
    assert any("F-factor" in n for n in r.notes)
    assert r.table.set_index("species").loc["NOx", "uncertainty_rel"] >= 0.10


def test_so2_from_sulfur_and_missing_data_errors():
    d = em_frame()
    d["fuel_sulfur_mass_frac"] = 0.0005
    r = EM.analyze(d.drop(columns=["so2_ppm"], errors="ignore"), [], ref_o2_pct=15.0)
    so2 = r.table.set_index("species").loc["SO2"]
    assert so2["mass_kg_h"] == pytest.approx(5.6 * 3600 * 0.0005 * 64.066 / 32.06)
    with pytest.raises(ValueError):
        EM.analyze(pd.DataFrame({"p_el_kw": [1.0, 1.0]}, index=idx(2)), [])


def test_pv_avoided_co2():
    assert EM.pv_avoided_co2_t(1_000_000.0, 0.5) == pytest.approx(500.0)


# --------------------------------------------------------------------- effluent
def ef_frame(n=48, flow=50.0, ph=7.5, tds=2000.0, temp=30.0, oil=3.0):
    return pd.DataFrame({"flow_m3_h": flow, "ph": ph, "tds_mg_l": tds, "temp_c": temp, "oil_grease_mg_l": oil},
                        index=idx(n, "1h"))


LIMITS = [EF.EffluentLimit("ph", "range", limit_min=6.5, limit_max=8.5),
          EF.EffluentLimit("tds_mg_l", "max", limit_max=2500.0),
          EF.EffluentLimit("oil_grease_mg_l", "max", limit_max=10.0)]


def test_compliance_ratio_directions():
    mx, mn = EF.EffluentLimit("tds_mg_l", "max", limit_max=100.0), EF.EffluentLimit("ph", "min", limit_min=6.0)
    rg = EF.EffluentLimit("ph", "range", limit_min=6.5, limit_max=8.5)
    dt = EF.EffluentLimit("temp_c", "delta_t", limit_max=3.0)
    assert EF.compliance_ratio(50, mx) == 0.5 and EF.compliance_ratio(150, mx) == 1.5
    assert EF.compliance_ratio(12, mn) == 0.5 and EF.compliance_ratio(3, mn) == 2.0   # below a minimum is bad
    assert EF.compliance_ratio(7.5, rg) == 0.0
    assert EF.compliance_ratio(8.5, rg) == pytest.approx(1.0) and EF.compliance_ratio(9.5, rg) > 1
    assert EF.compliance_ratio(5.0, rg) > 1                                              # too acidic
    assert EF.compliance_ratio(33.0, dt, receiving_temp_c=30.0) == pytest.approx(1.0)
    with pytest.raises(ValueError):
        EF.EffluentLimit("ph", "range", limit_min=9, limit_max=3)
    with pytest.raises(KeyError):
        EF.EffluentLimit("nonsense", "max", limit_max=1)


def test_stream_volume_load_and_status():
    spec = StreamSpec = EF.StreamSpec("CTB1", "cooling_tower_blowdown", "surface_water", receiving_temp_c=25.0, recoverable_frac=0.6)
    r = EF.analyze_stream(ef_frame(), spec, LIMITS)
    assert r.volume_m3 == pytest.approx(50.0 * 48)
    assert r.status == "compliant"
    t = r.params.set_index("param")
    assert t.loc["tds_mg_l", "load_kg_h"] == pytest.approx(2000.0 * 50.0 / 1000.0)     # 100 kg/h
    assert t.loc["tds_mg_l", "worst_ratio"] == pytest.approx(0.8)
    assert r.reuse_potential_m3 == pytest.approx(0.6 * 2400)
    assert r.thermal_load_kw == pytest.approx(50 * 1000 / 3600 * 4.186 * 5.0, rel=1e-6)


def test_exceedance_and_warning_status():
    spec = EF.StreamSpec("CTB1", "cooling_tower_blowdown")
    assert EF.analyze_stream(ef_frame(tds=3000.0), spec, LIMITS).status == "exceeded"
    r = EF.analyze_stream(ef_frame(tds=2400.0), spec, LIMITS)
    assert r.status == "warning" and any(d["param"] == "tds_mg_l" for d in r.diagnoses)
    d = ef_frame()
    d.iloc[5, d.columns.get_loc("ph")] = 10.2                                            # a single excursion
    r = EF.analyze_stream(d, spec, LIMITS)
    assert r.status == "exceeded"
    ph = r.params.set_index("param").loc["ph"]
    assert ph["exceed_fraction"] == pytest.approx(1 / 48) and ph["worst_ratio"] > 1
    assert EF.analyze_stream(ef_frame(), spec, []).status == "no_limits"


def test_limits_only_apply_to_their_destination():
    spec = EF.StreamSpec("X", "oily_water", destination="sewer")
    assert EF.analyze_stream(ef_frame(oil=500.0), spec, LIMITS).status == "no_limits"    # LIMITS are for surface_water


def test_flow_weighting():
    d = pd.DataFrame({"flow_m3_h": [10.0, 90.0], "tds_mg_l": [1000.0, 3000.0]}, index=idx(2, "1h"))
    r = EF.analyze_stream(d, EF.StreamSpec("S", "other"), [EF.EffluentLimit("tds_mg_l", "max", limit_max=5000.0)])
    assert r.params.set_index("param").loc["tds_mg_l", "mean_fw"] == pytest.approx(2800.0)


def test_below_detection_not_counted_unless_dl_exceeds_limit():
    d = ef_frame(oil=0.5)
    bdl = pd.DataFrame(False, index=d.index, columns=d.columns)
    bdl["oil_grease_mg_l"] = True
    ok = EF.analyze_stream(d, EF.StreamSpec("S", "oily_water"), LIMITS, below_dl=bdl)
    assert ok.params.set_index("param").loc["oil_grease_mg_l", "worst_ratio"] == pytest.approx(0.05)
    bad = EF.analyze_stream(ef_frame(oil=20.0), EF.StreamSpec("S", "oily_water"), LIMITS, below_dl=bdl)
    assert bad.status == "exceeded"                                                         # DL above the limit


def test_site_summary():
    a = EF.analyze_stream(ef_frame(), EF.StreamSpec("A", "cooling_tower_blowdown", recoverable_frac=0.5), LIMITS)
    b = EF.analyze_stream(ef_frame(tds=3000.0, flow=10.0), EF.StreamSpec("B", "ro_reject"), LIMITS)
    s = EF.site_summary([a, b], p_el_mwh_period=2000.0)
    assert s["total_volume_m3"] == pytest.approx(2400 + 480)
    assert s["specific_effluent_m3_mwh"] == pytest.approx(2880 / 2000)
    assert s["streams_exceeded"] == 1 and s["ci_max"] == pytest.approx(1.2)


def test_cooling_tower_salt_balance():
    e = 100.0
    assert EF.tower_blowdown(e, 5.0) == pytest.approx(25.0)
    assert EF.tower_blowdown(e, 5.0, drift_m3_h=0.5) == pytest.approx(24.5)
    assert EF.tower_makeup(e, 5.0) == pytest.approx(125.0)                    # E * COC/(COC-1)
    eff = EF.coc_upgrade_effect(e, 3.0, 6.0, hours_per_year=8000)
    assert eff["blowdown_from_m3_h"] == pytest.approx(50.0) and eff["blowdown_to_m3_h"] == pytest.approx(20.0)
    assert eff["effluent_saved_m3_yr"] == pytest.approx(30.0 * 8000)
    assert eff["blowdown_tds_factor"] == pytest.approx(2.0)                   # the effluent gets saltier
    with pytest.raises(ValueError):
        EF.tower_blowdown(e, 1.0)
    c = EF.coc_consistency(tds_blowdown=2400.0, tds_makeup=500.0, coc_reported=5.0)
    assert c["coc_from_tds"] == pytest.approx(4.8) and c["consistent"]
    assert not EF.coc_consistency(1000.0, 500.0, 5.0)["consistent"]

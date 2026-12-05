import pandas as pd
import pytest

from powerplant.core import steam as W, thermo
from powerplant.modules import combined_cycle as CC
from powerplant.modules import hrsg as HR
from powerplant.modules.common import Prices


def idx(n):
    return pd.date_range("2026-07-01", periods=n, freq="1min")


# ---------------------------------------------------------------------- HRSG
def hr_frame(n=20, balance=0.98, t_stack=100.0, pinch=10.0, p_steam=8_000.0, t_steam=500.0, t_fw=120.0,
             m_gas=500.0, t_in=600.0, **extra):
    g = thermo.EXHAUST
    q_gas = m_gas * (g.h(t_in) - g.h(t_stack))
    h_s, h_fw = W.h_pt(p_steam, t_steam), W.h_pt(p_steam * 1.15, t_fw)
    m_s = balance * q_gas / (h_s - h_fw)
    tsat = W.tsat_c(p_steam)
    row = {"gas_flow_kg_s": m_gas, "t_gas_in_c": t_in, "t_stack_c": t_stack, "steam_flow_kg_s": m_s,
           "p_steam_kpa": p_steam, "t_steam_c": t_steam, "t_fw_c": t_fw, "t_evap_gas_out_c": tsat + pinch,
           "t_eco_water_out_c": tsat - 5.0, "t_amb_c": 15.0, "dewpoint_acid_c": 45.0}
    row.update(extra)
    return pd.DataFrame([row] * n, index=idx(n))


def test_hrsg_balance_and_indices():
    r = HR.analyze(hr_frame())
    i = r.indices
    assert i["balance_ratio"] == pytest.approx(0.98, rel=1e-9)
    assert 0.6 < i["recovery_ratio"] < 0.95
    assert i["stack_loss_frac"] == pytest.approx(1 - i["recovery_ratio"])
    assert i["pinch_c"] == pytest.approx(10.0, abs=1e-6)
    assert i["eco_approach_c"] == pytest.approx(5.0, abs=1e-6)
    assert i["acid_margin_c"] == pytest.approx(55.0)
    assert i["superheat_c"] > 150
    assert not [d for d in r.diagnoses if d["code"] in ("HR-B01", "HR-P01", "HR-A01", "HR-E01")]


def test_hrsg_bad_meter_and_pinch_flagged():
    r = HR.analyze(hr_frame(balance=0.80, pinch=25.0))
    codes = {d["code"] for d in r.diagnoses}
    assert {"HR-B01", "HR-P01"} <= codes
    assert [d for d in r.diagnoses if d["code"] == "HR-B01"][0]["controllable"] is False


def test_hrsg_extra_recovery_potential_and_power_needs_user_eta():
    ref = HR.HRSGReference(t_stack_ref_c=90.0)
    r = HR.analyze(hr_frame(t_stack=140.0), ref)
    assert r.gap["t_stack_floor_c"] == pytest.approx(90.0)        # dew point 45 + 10 < 90
    assert r.gap["q_extra_kw"] > 0 and "p_extra_kw" not in r.gap   # no steam_cycle_eta -> no power estimate
    assert any("steam_cycle_eta not supplied" in a for a in r.assumptions)
    assert any(d["code"] == "HR-S01" for d in r.diagnoses)
    ref2 = HR.HRSGReference(t_stack_ref_c=90.0, steam_cycle_eta=0.25)
    r2 = HR.analyze(hr_frame(t_stack=140.0), ref2, hours_per_year=8000, electricity_per_kwh=0.05)
    assert r2.gap["p_extra_kw"] == pytest.approx(0.25 * r2.gap["q_extra_kw"])
    assert r2.gap["value_extra_yr"] == pytest.approx(r2.gap["p_extra_kw"] * 8000 * 0.05)


def test_hrsg_acid_dewpoint_limits_recovery_and_warns():
    ref = HR.HRSGReference(t_stack_ref_c=70.0, acid_margin_min_c=10.0)
    r = HR.analyze(hr_frame(t_stack=140.0, dewpoint_acid_c=110.0), ref)
    assert r.gap["t_stack_floor_c"] == pytest.approx(120.0)       # dew point + margin beats the reference
    r2 = HR.analyze(hr_frame(t_stack=115.0, dewpoint_acid_c=110.0), ref)
    assert any(d["code"] == "HR-A01" for d in r2.diagnoses)


def test_hrsg_input_checks_and_conversion():
    with pytest.raises(KeyError):
        HR.analyze(hr_frame().drop(columns=["t_stack_c"]))
    with pytest.raises(ValueError):
        HR.analyze(hr_frame().assign(t_fw_c=float("nan")))
    r = HR.analyze(hr_frame(p_el_kw=30_000.0, water_makeup_m3_h=6.0))
    assert r.indices["gas_to_power_eff"] == pytest.approx(30_000.0 / r.indices["q_gas_kw"])
    assert r.indices["makeup_m3_mwh"] == pytest.approx(6.0 / 30.0)
    assert r.uncertainty["balance_ratio_u95"] > 0


# ------------------------------------------------------------- combined cycle
LHV = 47_000.0


def cc_frame(n=20, t_stack=90.0, eta_b=0.32, t_amb=15.0, p_amb=101.325, p_gt=250_000.0, eta_gt=0.38,
             t_exh=600.0, db=0.0, aux=8_000.0, p_cond=7.0, ref=None):
    """Self-consistent CC data: p_st = eta_b * recovered heat (computed with the module's own balance)."""
    ref = ref or CC.CCReference(1.0, 1.0)
    m_gt = p_gt / eta_gt / LHV
    x = {"p_gt_kw": p_gt, "fuel_flow_kg_s": m_gt, "fuel_lhv_kj_kg": LHV, "t_exhaust_c": t_exh, "t_stack_c": t_stack,
         "t_amb_c": t_amb, "duct_burner_fuel_kg_s": db, "p_st_kw": 1.0, "p_aux_kw": aux}
    q_rec = CC._core(x, ref)["q_recovered_kw"]
    row = {**x, "p_st_kw": eta_b * q_rec, "p_amb_kpa": p_amb, "p_cond_kpa": p_cond}
    return pd.DataFrame([row] * n, index=idx(n))


def cc_ref(**k):
    healthy = CC.analyze(cc_frame(), CC.CCReference(1.0, 1.0)).indices
    base = dict(rated_net_power_iso_kw=healthy["p_net_kw"], design_hr_net_iso_kj_kwh=healthy["hr_net_kj_kwh"],
                eta_bottoming_ref=0.32, t_stack_ref_c=90.0, p_cond_ref_kpa=7.0)
    base.update(k)
    return CC.CCReference(**base)


def test_cc_indices_plausible_and_recovered():
    r = CC.analyze(cc_frame(), cc_ref())
    i = r.indices
    assert i["eta_bottoming"] == pytest.approx(0.32, rel=1e-9)
    assert 0.50 < i["eta_plant_net"] < 0.62                       # modern CC order of magnitude
    assert 6_000 < i["hr_net_kj_kwh"] < 7_500
    assert 0.25 < i["st_share"] < 0.40
    assert i["q_recovered_kw"] < i["q_exh_kw"]
    assert r.correction_source == "generic"
    assert r.gap["hr_gap_total_kj_kwh"] == pytest.approx(0, abs=1e-6)
    assert r.gap["hr_controllable_kj_kwh"] == 0 and r.diagnoses == []


def test_cc_hot_stack_found_and_gap_closes():
    r = CC.analyze(cc_frame(t_stack=130.0), cc_ref(), Prices(fuel_per_gj=2.0, annual_hours=8000))
    assert r.gap["dhr_stack_temperature_kj_kwh"] > 0
    assert r.gap["dhr_bottoming_cycle_efficiency_kj_kwh"] == pytest.approx(0, abs=1e-6)
    assert abs(r.gap["dhr_gt_side_and_unexplained_kj_kwh"]) < 2.0            # model recovers the whole gap
    assert any(d["code"] == "CC-S01" for d in r.diagnoses)
    assert r.gap["fuel_controllable_cost_yr"] == pytest.approx(2 * r.gap["fuel_controllable_gj_yr"])


def test_cc_weak_bottoming_cycle_found():
    r = CC.analyze(cc_frame(eta_b=0.29), cc_ref())
    assert r.gap["dhr_bottoming_cycle_efficiency_kj_kwh"] > 0
    assert abs(r.gap["dhr_gt_side_and_unexplained_kj_kwh"]) < 2.0
    assert any(d["code"] == "CC-B01" for d in r.diagnoses)


def test_cc_gt_degradation_is_not_blamed_on_the_steam_side():
    r = CC.analyze(cc_frame(eta_gt=0.36), cc_ref())
    assert r.gap["hr_controllable_kj_kwh"] == pytest.approx(0, abs=1e-6)
    assert r.gap["dhr_gt_side_and_unexplained_kj_kwh"] > 0
    assert any(d["code"] == "CC-G01" for d in r.diagnoses)


def test_cc_ambient_is_separated_from_defects():
    r = CC.analyze(cc_frame(t_amb=35.0), cc_ref())
    assert r.indices["hr_corr_amb_kj_kwh"] < r.indices["hr_net_kj_kwh"]       # hot day raises the raw heat rate
    assert r.gap["dhr_ambient_conditions_not_blamed_kj_kwh"] > 0


def test_cc_duct_burner_and_condenser_and_checks():
    r = CC.analyze(cc_frame(db=2.0, p_cond=9.0), cc_ref())
    assert r.indices["duct_burner_fuel_share"] > 0.05
    assert any(d["code"] == "CC-K01" for d in r.diagnoses)
    with pytest.raises(KeyError):
        CC.analyze(cc_frame().drop(columns=["t_stack_c"]), cc_ref())
    assert r.uncertainty["hr_net_kj_kwh_u95"] > 0
    assert any("energy balance" in a for a in r.assumptions)

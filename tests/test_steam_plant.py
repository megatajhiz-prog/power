import numpy as np
import pandas as pd
import pytest
from scipy.optimize import brentq

from powerplant.core import steam as W
from powerplant.modules import steam_plant as ST
from powerplant.modules.common import Prices

ETA_B, ETA_HP, LHV = 0.93, 0.85, 47_000.0


def make(n=30, t_cw_in=20.0, rise=10.0, ttd=3.0, o2=3.0, t_flue=130.0, eta_b=ETA_B, eta_hp=ETA_HP,
         m_s=270.0, aux=20_000.0, p_gross=330_000.0, reheat=True, **extra):
    """Self-consistent synthetic 330 MW unit: fuel flow is solved so the direct boiler efficiency equals eta_b."""
    p_ms, t_ms, p_crh, p_hrh, t_hrh, t_fw = 16_700.0, 538.0, 3_800.0, 3_400.0, 538.0, 250.0
    h_ms, h_fw = W.h_pt(p_ms, t_ms), W.h_pt(p_ms * 1.15, t_fw)
    q = m_s * (h_ms - h_fw)
    row = {"steam_flow_kg_s": m_s, "p_ms_kpa": p_ms, "t_ms_c": t_ms, "t_fw_c": t_fw}
    if reheat:
        h_s, _ = W.isentropic_h(p_ms, t_ms, p_crh)
        h_crh = h_ms - eta_hp * (h_ms - h_s)
        t_crh = brentq(lambda t: W.h_pt(p_crh, t) - h_crh, 200, 500)
        q += 0.85 * m_s * (W.h_pt(p_hrh, t_hrh) - h_crh)
        row.update({"p_rh_in_kpa": p_crh, "t_rh_in_c": t_crh, "p_rh_out_kpa": p_hrh, "t_rh_out_c": t_hrh})
    t_out = t_cw_in + rise
    row.update({"p_el_kw": p_gross, "p_aux_kw": aux, "fuel_lhv_kj_kg": LHV, "fuel_flow_kg_s": q / (eta_b * LHV),
                "p_cond_kpa": W.psat_kpa(t_out + ttd), "t_cw_in_c": t_cw_in, "t_cw_out_c": t_out,
                "t_flue_c": t_flue, "o2_flue_pct": o2, "co_flue_ppm": 20.0, "t_air_in_c": 25.0})
    row.update(extra)
    idx = pd.date_range("2026-07-01", periods=n, freq="1min")
    return pd.DataFrame([row] * n, index=idx)


def consistent(**kw):
    """Synthetic data in which the power really drops by the back-pressure penalty (so measured HR reflects it)."""
    r0 = ST.analyze(make(**kw), ref())
    loss = r0.gap["condenser_power_loss_kw"] + r0.gap["condenser_env_power_loss_kw"]
    return make(**{**kw, "p_gross": 330_000.0 - loss})


def ref(**k):
    hr0 = ST.analyze(make(), ST.STReference(310_000, 9000, ETA_B)).indices["hr_net_kj_kwh"]
    base = dict(design_steam_flow_kg_s=270.0, rated_net_power_kw=310_000.0, design_hr_net_kj_kwh=hr0, design_boiler_eff=ETA_B, eta_hp_ref=ETA_HP)
    base.update(k)
    return ST.STReference(**base)


def test_boiler_direct_hp_and_heat_rate_recovered():
    r = ST.analyze(make(), ref())
    i = r.indices
    assert i["eta_b_direct"] == pytest.approx(ETA_B, rel=1e-9)
    assert i["eta_hp"] == pytest.approx(ETA_HP, rel=1e-6)
    assert i["p_net_kw"] == pytest.approx(310_000)
    assert i["hr_net_kj_kwh"] == pytest.approx(i["q_fuel_kw"] / 310_000 * 3600)
    assert 8_500 < i["hr_net_kj_kwh"] < 10_500                      # plausible 330 MW subcritical reheat unit
    assert 0.34 < i["eta_unit_net"] < 0.42
    assert i["tchr_kj_kwh"] < i["hr_net_kj_kwh"]                    # cycle heat rate excludes boiler loss and aux
    assert i["load_frac"] == pytest.approx(1.0)


def test_indirect_boiler_method_is_plausible():
    i = ST.analyze(make(), ref()).indices
    assert 0.05 < i["loss_total"] < 0.09                            # ~ 5-9 % total loss (LHV basis, gas, 130 degC, 3 % O2)
    assert i["loss_dry_gas"] > i["loss_moisture"] > 0
    assert i["loss_radiation"] == pytest.approx(0.004)
    # reference check: hotter stack and more air increase the loss
    x = {k: float(v) for k, v in make().mean().items()}
    base = ST.boiler_losses_indirect(x, ref())["total"]
    assert ST.boiler_losses_indirect(x, ref(), t_flue_c=170.0)["total"] > base
    assert ST.boiler_losses_indirect(x, ref(), o2_pct=6.0)["total"] > base


def test_healthy_unit_has_no_gap_and_no_findings():
    r = ST.analyze(make(), ref(), Prices(fuel_per_gj=2.0))
    assert r.gap["hr_gap_total_kj_kwh"] == pytest.approx(0, abs=1e-6)
    assert r.indices["dp_cond_kpa"] == pytest.approx(0, abs=1e-9)
    assert r.gap["hr_controllable_kj_kwh"] == pytest.approx(0, abs=1e-9)
    assert r.gap["fuel_controllable_cost_yr"] == 0
    assert not [d for d in r.diagnoses if d["code"] in ("ST-K01", "ST-K02", "ST-B01", "ST-B02", "ST-T01")]


def test_hot_cooling_water_is_environmental_not_blamed():
    r = ST.analyze(consistent(t_cw_in=28.0), ref())
    assert r.indices["p_cond_expected_kpa"] > W.psat_kpa(33.0) * 1.5
    assert r.gap["dhr_condenser_environmental_kj_kwh"] > 20
    assert r.gap["hr_controllable_kj_kwh"] == pytest.approx(0, abs=1e-6)       # nothing to fix
    assert abs(r.gap["dhr_unexplained_kj_kwh"]) < 3.0                           # fully explained
    assert not any(d["code"].startswith("ST-K") for d in r.diagnoses)


def test_fouled_condenser_is_found_and_costed():
    r = ST.analyze(consistent(ttd=8.0), ref(), Prices(fuel_per_gj=2.0, annual_hours=8000))
    assert r.indices["ttd_c"] == pytest.approx(8.0, abs=1e-6)
    assert r.indices["dp_cond_kpa"] > 1.0
    assert r.gap["condenser_power_loss_kw"] > 1_000
    assert r.gap["dhr_condenser_fouling_air_kj_kwh"] > 0
    assert r.gap["dhr_condenser_cw_flow_loading_kj_kwh"] == pytest.approx(0, abs=1e-6)
    assert any(d["code"] == "ST-K01" for d in r.diagnoses)
    p_net = r.indices["p_net_kw"]
    assert r.gap["fuel_controllable_gj_yr"] == pytest.approx(r.gap["hr_controllable_kj_kwh"] * p_net * 8000 / 1e6)
    assert r.gap["fuel_controllable_cost_yr"] == pytest.approx(2 * r.gap["fuel_controllable_gj_yr"])
    assert abs(r.gap["dhr_unexplained_kj_kwh"]) < 3.0                           # the model finds the whole gap again


def test_low_cooling_water_flow_detected():
    r = ST.analyze(make(rise=15.0), ref())            # same heat, less flow -> larger rise
    assert any(d["code"] == "ST-K02" for d in r.diagnoses)
    assert r.gap["dhr_condenser_cw_flow_loading_kj_kwh"] > 0


def test_excess_air_and_stack_temperature():
    r = ST.analyze(make(o2=5.5, t_flue=165.0), ref())
    codes = {d["code"] for d in r.diagnoses}
    assert {"ST-B01", "ST-B02"} <= codes
    assert r.gap["dhr_boiler_excess_air_kj_kwh"] > 0 and r.gap["dhr_boiler_stack_temperature_kj_kwh"] > 0
    # a hotter stack costs more than 1.5 % of heat rate here (35 K ~ 1.3 pts of efficiency)
    assert r.gap["dhr_boiler_stack_temperature_kj_kwh"] / r.indices["hr_net_kj_kwh"] > 0.005
    # better than reference is not credited as a loss
    ok = ST.analyze(make(o2=2.0, t_flue=110.0), ref())
    assert ok.gap["dhr_boiler_excess_air_kj_kwh"] == 0 and ok.gap["dhr_boiler_stack_temperature_kj_kwh"] == 0


def test_direct_indirect_disagreement_flags_instrument_problem():
    r = ST.analyze(make(eta_b=0.88), ref())           # direct says 88 %, losses say ~93 %
    assert abs(r.indices["eta_b_method_gap"]) > 0.02
    d = [x for x in r.diagnoses if x["code"] == "ST-B03"]
    assert d and d[0]["controllable"] is False


def test_hp_degradation_detected():
    r = ST.analyze(make(eta_hp=0.80), ref())
    assert r.indices["eta_hp"] == pytest.approx(0.80, rel=1e-6)
    assert any(d["code"] == "ST-T01" for d in r.diagnoses)


def test_uncertainty_and_contributors():
    r = ST.analyze(make(), ref())
    assert 0 < r.uncertainty["hr_net_kj_kwh_u95"] < 0.02 * r.indices["hr_net_kj_kwh"]
    assert 0 < r.uncertainty["eta_b_direct_u95"] < 0.02
    assert "fuel_flow_kg_s" in r.contributions["hr_net_kj_kwh"] or "p_el_kw" in r.contributions["hr_net_kj_kwh"]


def test_part_load_reference_uses_curve():
    r = ST.analyze(make(p_gross=186_000.0, aux=17_000.0, m_s=170.0), ref())      # ~55 % load
    assert r.indices["steam_load_frac"] == pytest.approx(170 / 270)
    assert r.gap["hr_ref_kj_kwh"] == pytest.approx(ref().design_hr_net_kj_kwh * (1.09 + (1.055 - 1.09) * (170 / 270 - 0.6) / 0.1), rel=1e-9)


def test_without_reheat_and_input_checks():
    r = ST.analyze(make(reheat=False), ref())
    assert "eta_hp" not in r.indices and r.indices["eta_b_direct"] == pytest.approx(ETA_B, rel=1e-9)
    with pytest.raises(KeyError):
        ST.analyze(make().drop(columns=["p_cond_kpa"]), ref())
    with pytest.raises(ValueError):
        ST.analyze(make().assign(t_flue_c=np.nan), ref())


def test_other_fuel_degrades_gracefully():
    r = ST.analyze(make(), ref(fuel="coal"))
    assert "eta_b_indirect" not in r.indices
    assert any("indirect boiler method unavailable" in a for a in r.assumptions)
    assert r.assumptions[0].startswith("reheat flow")


def test_makeup_water_and_blowdown_rule():
    r = ST.analyze(make(water_makeup_m3_h=62.0, water_blowdown_m3_h=12.0), ref())
    assert r.indices["makeup_m3_mwh"] == pytest.approx(62.0 / 310.0)
    assert any(d["code"] == "ST-W01" for d in r.diagnoses)

import numpy as np
import pandas as pd
import pytest

from powerplant.modules import diesel as DG
from powerplant.modules.common import Prices

LHV = 42_700.0


def ref(**k):
    base = dict(rated_power_kw=5_000.0, sfc_ref_g_kwh=200.0)
    base.update(k)
    return DG.DGReference(**base)


def make(n=30, load=0.9, t_amb=25.0, sfc_mult=1.0, spread=15.0, t_charge=45.0, p_amb=101.0, p_charge=300.0,
         lube=3.0, t_exh=420.0, jacket_dt=8.0, jacket_flow=150.0, **extra):
    r = ref()
    dt = max(t_amb - r.t_ref_c, 0.0)
    cap = r.rated_power_kw * (1 - r.derate_per_k * dt)
    p = load * cap
    sfc = r.sfc_ref_g_kwh * float(r.part_load(np.clip(load, 0.25, 1.0))) * (1 + r.sfc_per_k * dt) * sfc_mult
    row = {"p_el_kw": p, "fuel_flow_kg_s": sfc * p / 3.6e6, "fuel_lhv_kj_kg": LHV, "t_amb_c": t_amb, "p_amb_kpa": p_amb,
           "t_exh_spread_c": spread, "t_charge_c": t_charge, "p_charge_kpa": p_charge, "lube_oil_flow_kg_h": lube,
           "t_exh_mean_c": t_exh, "t_jacket_in_c": 70.0, "t_jacket_out_c": 70.0 + jacket_dt, "jacket_flow_m3_h": jacket_flow,
           "water_makeup_m3_h": 0.2}
    row.update(extra)
    return pd.DataFrame([row] * n, index=pd.date_range("2026-07-01", periods=n, freq="1min"))


def test_indices_and_healthy_engine():
    r = DG.analyze(make(), ref(), Prices(fuel_per_gj=2.0))
    i = r.indices
    assert i["sfc_g_kwh"] == pytest.approx(200.0 * (1.02 - 0.02 * (0.9 - 0.75) / 0.25), rel=1e-9)
    assert i["eta_el"] == pytest.approx(3.6e6 / (i["sfc_g_kwh"] * LHV), rel=1e-9)
    assert 0.38 < i["eta_el"] < 0.48                         # plausible medium-speed diesel
    assert i["load_frac"] == pytest.approx(0.9)
    assert r.gap["sfc_gap_g_kwh"] == pytest.approx(0, abs=1e-9)
    assert r.gap["fuel_excess_cost_yr"] == 0
    assert not [d for d in r.diagnoses if d["code"] in ("DG-S01", "DG-T01", "DG-C01", "DG-C02", "DG-L01", "DG-O01")]
    assert r.correction_source == "generic"
    assert r.indices["makeup_m3_mwh"] == pytest.approx(0.2 / 4.5)


def test_hot_day_derates_but_is_not_blamed():
    r = DG.analyze(make(t_amb=40.0), ref())
    assert r.indices["capability_kw"] == pytest.approx(5_000 * (1 - 0.005 * 15))
    assert r.indices["load_frac"] == pytest.approx(0.9)       # same load relative to site capability
    assert r.gap["sfc_gap_g_kwh"] == pytest.approx(0, abs=1e-9)


def test_fuel_penalty_is_found_and_costed():
    r = DG.analyze(make(sfc_mult=1.06), ref(), Prices(fuel_per_gj=2.0, annual_hours=6000, co2_kg_per_gj=74.0))
    assert r.gap["sfc_gap_frac"] == pytest.approx(0.06, rel=1e-6)
    p = r.indices["capability_kw"] * 0.9
    kg_h = r.gap["sfc_gap_g_kwh"] * p / 1000.0
    gj = kg_h * 6000 * LHV / 1e6
    assert r.gap["fuel_excess_gj_yr"] == pytest.approx(gj, rel=1e-9)
    assert r.gap["fuel_excess_cost_yr"] == pytest.approx(2 * gj)
    assert r.gap["co2_excess_t_yr"] == pytest.approx(gj * 74.0 / 1000.0)
    # a 6 % excess is inside the measurement uncertainty (u95 ~8 %): no verdict; a 20 % excess is flagged
    assert not any(d["code"] == "DG-S01" for d in r.diagnoses)
    big = DG.analyze(make(sfc_mult=1.20), ref())
    assert any(d["code"] == "DG-S01" for d in big.diagnoses)


def test_part_load_penalty_is_reference_not_defect():
    r = DG.analyze(make(load=0.5), ref())
    assert r.gap["sfc_ref_g_kwh"] == pytest.approx(200.0 * 1.08)
    assert r.gap["sfc_gap_g_kwh"] == pytest.approx(0, abs=1e-9)
    low = DG.analyze(make(load=0.3), ref())
    d = [x for x in low.diagnoses if x["code"] == "DG-L01"]
    assert d and d[0]["controllable"] is False


def test_engine_health_indicators_use_user_references_only():
    r = DG.analyze(make(spread=70.0, t_charge=70.0, p_charge=250.0, lube=12.0), ref(t_charge_ref_c=45.0, pr_charge_ref=3.0, lube_ref_g_kwh=1.0))
    codes = {d["code"] for d in r.diagnoses}
    assert {"DG-T01", "DG-C01", "DG-C02", "DG-O01"} <= codes
    r2 = DG.analyze(make(t_charge=70.0, p_charge=250.0, lube=12.0), ref())          # no references supplied -> no verdicts
    assert not {"DG-C01", "DG-C02", "DG-O01"} & {d["code"] for d in r2.diagnoses}


def test_waste_heat_balance_and_potential():
    r = DG.analyze(make(), ref(), Prices(fuel_per_gj=2.0, annual_hours=7000))
    w = r.waste_heat
    q_jacket = 150.0 * 1000 / 3600 * 4.186 * 8.0
    assert w["jacket_heat_kw"] == pytest.approx(q_jacket)
    q_fuel = r.indices["q_fuel_kw"]
    assert w["exhaust_heat_kw"] == pytest.approx(q_fuel * 0.95 - 4500.0 - q_jacket)
    assert 0 < w["exhaust_recoverable_kw"] < w["exhaust_heat_kw"]
    assert w["recoverable_total_kw"] == pytest.approx(w["exhaust_recoverable_kw"] + q_jacket)
    assert w["recoverable_gj_yr"] == pytest.approx(w["recoverable_total_kw"] * 3600 * 7000 / 1e6)
    assert w["fuel_displaced_value_yr"] == pytest.approx(w["recoverable_gj_yr"] / 0.9 * 2.0)
    assert any(d["code"] == "DG-H01" for d in r.diagnoses)
    cold = DG.analyze(make(t_exh=170.0), ref())
    assert cold.waste_heat["exhaust_recoverable_kw"] == 0                          # already below the stack minimum


def test_uncertainty_and_input_checks():
    r = DG.analyze(make(), ref())
    assert 0 < r.uncertainty["sfc_rel_u95"] < 0.12
    assert r.contributions
    with pytest.raises(KeyError):
        DG.analyze(make().drop(columns=["t_amb_c"]), ref())
    with pytest.raises(ValueError):
        DG.analyze(make(load=0.0), ref())
    with pytest.raises(ValueError):
        DG.analyze(make().assign(p_el_kw=np.nan), ref())

import pytest

from powerplant.modules import water_balance as WB
from powerplant.modules.common import Prices
from powerplant.modules.effluent import coc_upgrade_effect


def site(**kw):
    base = dict(intake_m3=24_360.0, p_el_mwh=30_000.0, period_h=720.0, evap_m3=18_000.0, drift_m3=90.0, ct_blowdown_m3=4_500.0,
                boiler_blowdown_m3=300.0, steam_loss_m3=400.0, demin_reject_m3=600.0, process_consumed_m3=200.0,
                wash_m3=20.0, domestic_m3=150.0, leak_m3=100.0)
    base.update(kw)
    return WB.SiteWater(**base)


def codes(r):
    return {d["code"] for d in r.diagnoses}


def test_closed_balance_and_specific_values():
    r = WB.analyze(site())
    i = r.indices
    assert i["unaccounted_m3"] == pytest.approx(0, abs=1e-9)
    assert i["closure_error_pct"] == pytest.approx(0, abs=1e-9)
    assert i["consumptive_m3"] == pytest.approx(18_000 + 90 + 400 + 200)
    assert i["discharge_m3"] == pytest.approx(4_500 + 300 + 600 + 20 + 150)
    assert i["specific_intake_m3_mwh"] == pytest.approx(24_360 / 30_000)
    assert i["coc_from_flows"] == pytest.approx((18_000 + 90 + 4_500) / (4_500 + 90))
    assert not r.diagnoses
    assert r.table.iloc[0]["key"] == "evap_m3"                     # sorted by volume
    assert r.table["m3"].sum() == pytest.approx(24_360)            # all rows + unaccounted add up to the intake


def test_closure_error_only_flagged_when_larger_than_meter_uncertainty():
    big = WB.analyze(site(intake_m3=24_360 * 1.08))
    assert big.uncertainty["closure_significant"] == 1.0
    assert "WB-C01" in codes(big)
    small = WB.analyze(site(intake_m3=24_360 * 1.03))              # inside what 2 % meters can explain
    assert small.uncertainty["closure_significant"] == 0.0
    assert "WB-C01" not in codes(small)
    neg = WB.analyze(site(intake_m3=24_360 * 0.90))
    assert neg.indices["unaccounted_m3"] < 0
    assert "WB-C01" in codes(neg)


def test_storage_change_closes_the_balance():
    r = WB.analyze(site(intake_m3=24_360 + 500.0, storage_delta_m3=500.0))
    assert r.indices["unaccounted_m3"] == pytest.approx(0, abs=1e-9)


def test_evaporation_check_against_rejected_heat():
    ok = WB.analyze(site(heat_rejected_mwh=15_000.0))
    assert ok.indices["evap_ratio"] == pytest.approx(1.0, abs=0.03)
    assert "WB-E01" not in codes(ok)
    bad = WB.analyze(site(heat_rejected_mwh=9_000.0))
    assert "WB-E01" in codes(bad)


def test_coc_tds_consistency_and_target_saving():
    r = WB.analyze(site(tds_blowdown=2_500.0, tds_makeup=500.0), WB.WaterBalanceReference(coc_target=8.0), Prices(water_per_m3=0.5, annual_hours=8000))
    assert r.indices["coc_from_tds"] == pytest.approx(5.0)
    assert "WB-K02" not in codes(r)                                # 5.0 vs 4.92
    eff = coc_upgrade_effect(18_000 / 720, r.indices["coc_from_flows"], 8.0, 90 / 720, 8000)
    assert r.gap["coc_makeup_saved_m3_yr"] == pytest.approx(eff["makeup_saved_m3_yr"])
    assert r.gap["coc_makeup_saved_m3_yr"] > 0
    assert r.gap["coc_saving_cost_yr"] == pytest.approx(0.5 * eff["makeup_saved_m3_yr"])
    assert "WB-K01" in codes(r)
    bad = WB.analyze(site(tds_blowdown=1_500.0, tds_makeup=500.0))
    assert "WB-K02" in codes(bad)


def test_benchmark_gap_leak_and_reuse():
    pr = Prices(water_per_m3=2.0, annual_hours=7200)
    r = WB.analyze(site(leak_m3=100.0, reuse_potential_m3=300.0), WB.WaterBalanceReference(benchmark_m3_mwh=0.7), pr)
    g = (24_360 / 30_000 - 0.7)
    assert r.gap["specific_gap_m3_mwh"] == pytest.approx(g)
    assert r.gap["excess_m3_period"] == pytest.approx(g * 30_000)
    assert r.gap["excess_m3_yr"] == pytest.approx(g * 30_000 * 10)         # 7200 h / 720 h
    assert r.gap["excess_cost_yr"] == pytest.approx(g * 30_000 * 10 * 2.0)
    assert r.gap["reuse_potential_m3_yr"] == pytest.approx(3000)
    assert {"WB-S01", "WB-R01"} <= codes(r)
    leaky = WB.analyze(site(intake_m3=24_360 + 900.0, leak_m3=1_000.0))
    assert "WB-L01" in codes(leaky)


def test_db_row_matches_table_columns():
    r = WB.analyze(site(reuse_m3=500.0))
    row = r.to_db_row()
    assert set(row) == {"w_intake_m3", "w_evap_m3", "w_drift_m3", "w_blowdown_m3", "w_process_m3", "w_leak_m3",
                        "w_storage_delta_m3", "closure_error_pct", "coc", "specific_water_m3_mwh"}
    # blowdown + process + evap + drift + leak + storage + unaccounted = intake
    total = row["w_evap_m3"] + row["w_drift_m3"] + row["w_blowdown_m3"] + row["w_process_m3"] + row["w_leak_m3"] + row["w_storage_delta_m3"]
    assert total == pytest.approx(row["w_intake_m3"])
    assert r.indices["recycle_ratio"] == pytest.approx(500 / (24_360 + 500))


def test_input_checks():
    with pytest.raises(ValueError):
        WB.analyze(site(intake_m3=0.0))
    with pytest.raises(ValueError):
        WB.analyze(site(evap_m3=-1.0))
    with pytest.raises(ValueError):
        WB.analyze(site(p_el_mwh=0.0))

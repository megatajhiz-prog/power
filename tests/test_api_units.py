"""Every unit type through the API, with the same synthetic frames as the module tests."""
import json

import numpy as np
import pandas as pd
import pytest

from powerplant import api
from powerplant.modules import steam_plant as STP, combined_cycle as CCM, diesel as DGM, expanders as EXM, photovoltaic as PVM, hrsg as HRM
import test_steam_plant as tst
import test_cc_hrsg as tcc
import test_diesel as tdg
import test_expanders as tex
import test_photovoltaic as tpv


def payload(df, unit, reference, **kw):
    df = df.select_dtypes("number")
    rows = [[t.strftime("%Y-%m-%d %H:%M:%S")] + [None if not np.isfinite(x) else float(x) for x in r] for t, r in zip(df.index, df.values)]
    p = {"unit_type": unit, "data": {"columns": ["timestamp"] + list(df.columns), "rows": rows}, "reference": reference,
         "options": {"steady": False, "flatline_n": 100000}}   # synthetic frames are noise-free
    p.update(kw)
    return p


CASES = {
    "ST": (lambda: tst.make(),
           lambda: dict(design_steam_flow_kg_s=270.0, rated_net_power_kw=310_000.0, design_hr_net_kj_kwh=9000.0,
                        design_boiler_eff=tst.ETA_B, eta_hp_ref=tst.ETA_HP),
           lambda df, ref: STP.analyze(df, STP.STReference(**ref))),
    "CC": (lambda: tcc.cc_frame(),
           lambda: dict(rated_net_power_iso_kw=250_000.0, design_hr_net_iso_kj_kwh=6500.0, eta_bottoming_ref=0.32,
                        t_stack_ref_c=90.0, p_cond_ref_kpa=7.0),
           lambda df, ref: CCM.analyze(df, CCM.CCReference(**ref))),
    "HR": (lambda: tcc.hr_frame(), lambda: dict(t_stack_ref_c=90.0),
           lambda df, ref: HRM.analyze(df, HRM.HRSGReference(**ref))),
    "DG": (lambda: tdg.make(), lambda: dict(rated_power_kw=5_000.0, sfc_ref_g_kwh=200.0),
           lambda df, ref: DGM.analyze(df, DGM.DGReference(**ref))),
    "GE": (lambda: tex.frame(tex.ge_row()), lambda: dict(eta_is_ref=0.80),
           lambda df, ref: EXM.analyze_ge(df, EXM.ExpanderReference(**ref))),
    "SE": (lambda: tex.frame(tex.se_row()), lambda: dict(eta_is_ref=0.70),
           lambda df, ref: EXM.analyze_se(df, EXM.ExpanderReference(**ref))),
    "PV": (lambda: tpv.day(), lambda: dict(pr_ref_tc=tpv.PR),
           lambda df, ref: PVM.analyze(df, PVM.PVReference(**ref))),
}


@pytest.mark.parametrize("unit", sorted(CASES))
def test_unit_matches_direct_module_call(unit):
    frame, ref, direct = CASES[unit]
    df, rf = frame(), ref()
    res = api.handle(payload(df, unit, rf))
    assert res["ok"], res
    assert res["unit_type"] == unit and res["n_used"] > 0 and res["summary"]
    json.dumps(res, allow_nan=False)
    d = direct(df.select_dtypes("number"), rf)
    # PV: validation drops the 9 out-of-range irradiance samples, so only the ratio (not the energies) must agree
    keys = ["pr_tc"] if unit == "PV" else list(d.indices)
    for k in keys:
        v = d.indices[k]
        if isinstance(v, float) and np.isfinite(v):
            assert res["summary"][k] == pytest.approx(v, rel=1e-6, abs=1e-9), k


def test_defaults_for_optional_reference_and_hr_extra_arguments():
    res = api.handle(payload(tcc.hr_frame(), "HR", {}, analysis={"hours_per_year": 4000}))
    assert res["ok"]
    res2 = api.handle(payload(tpv.day(), "PV", {}))
    assert res2["ok"] and res2["summary"]
    bad = api.handle(payload(tcc.hr_frame(), "HR", {}, analysis={"nope": 1}))
    assert "unknown analysis" in bad["error"]


def test_required_reference_and_coercion_errors():
    r = api.handle(payload(tdg.make(), "DG", {}))
    assert not r["ok"] and "rated_power_kw" in r["error"] and "sfc_ref_g_kwh" in r["error"]
    r = api.handle(payload(tdg.make(), "DG", {"rated_power_kw": "abc", "sfc_ref_g_kwh": 200}))
    assert not r["ok"] and "invalid value" in r["error"]
    r = api.handle(payload(tcc.hr_frame(), "HR", {"gas": 1}))
    assert "cannot be set" in r["error"]
    r = api.handle(payload(tcc.hr_frame(), "HR", {"balance_ok_range": [0.9]}))
    assert not r["ok"]


def test_user_part_load_curve_and_range():
    ref = dict(rated_power_kw=5_000.0, sfc_ref_g_kwh=200.0, part_load={"load": [0.25, 0.5, 1.0], "factor": [1.4, 1.1, 1.0]})
    assert api.handle(payload(tdg.make(), "DG", ref))["ok"]
    ref["part_load"] = {"load": [0.5, 0.25], "factor": [1.1, 1.4]}
    assert "increasing" in api.handle(payload(tdg.make(), "DG", ref))["error"]
    r = api.handle(payload(tcc.hr_frame(), "HR", {"balance_ok_range": [0.9, 1.05]}))
    assert r["ok"]


def test_periods_for_non_gt_unit():
    df = tdg.make(n=200)
    res = api.handle(payload(df, "DG", {"rated_power_kw": 5_000.0, "sfc_ref_g_kwh": 200.0}, periods="day", options={"steady": False, "flatline_n": 100000}))
    assert res["ok"] and res["mode"] == "periods" and res["table"][0]["n_used"] > 100


def test_schema_covers_every_unit_and_matches_the_registry():
    sc = api.schema()
    assert set(sc) == set(api.ANALYZERS) == {"GT", "ST", "CC", "HR", "DG", "GE", "SE", "PV"}
    json.dumps(api._clean(sc), allow_nan=False)
    for ut, s in sc.items():
        names = {f["name"] for f in s["reference"]}
        assert "curves" not in names and "gas" not in names
        assert all(f["kind"] in ("number", "text", "range", "curve") for f in s["reference"])
        assert all(f["help"] for f in s["reference"]), [f["name"] for f in s["reference"] if not f["help"]]
        assert s["required_columns"] and all(c in {v["name"] for v in s["variables"]} for c in s["required_columns"])
    assert [f["name"] for f in sc["DG"]["reference"] if f["required"]] == ["rated_power_kw", "sfc_ref_g_kwh"]
    assert sc["HR"]["reference_required"] is False and sc["GT"]["reference_required"] is True
    assert sc["PV"]["constant_ok"] == ["p_stc_kwp", "p_ac_rated_kw"]

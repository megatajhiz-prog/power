import numpy as np
import pandas as pd
import pytest

from powerplant import api
from powerplant.modules import effluent as EF
from powerplant.modules import emissions as EM


def records(df, extra=None):
    cols = ["timestamp"] + list(df.columns)
    rows = [[t.strftime("%Y-%m-%d %H:%M:%S")] + [None if pd.isna(v) else float(v) for v in r]
            for t, r in zip(df.index, df.to_numpy())]
    return {"columns": cols, "rows": rows}


def em_df(n=60, nox=40.0, o2=14.0):
    rng = np.random.default_rng(1)
    idx = pd.date_range("2024-01-01", periods=n, freq="1min")
    return pd.DataFrame({"nox_ppm": nox + rng.normal(0, .3, n), "co_ppm": 10 + rng.normal(0, .2, n), "o2_stack_pct": o2,
                         "stack_flow_nm3_h": 800_000.0, "p_el_kw": 100_000.0 + rng.normal(0, 50, n),
                         "fuel_flow_kg_s": 5.6, "fuel_lhv_kj_kg": 48_000.0, "fuel_carbon_mass_frac": 0.75}, index=idx)


def test_emissions_via_api_matches_module():
    df = em_df()
    req = {"analysis_kind": "emissions", "unit_type": "GT", "data": records(df),
           "emissions": {"ref_o2_pct": 15.0, "gwp": {"CH4": 28.0},
                         "limits": [{"species": "NOx", "value": 50.0, "unit": "mg/Nm3", "ref_o2_pct": 15.0,
                                     "standard_name": "site permit"}]},
           "options": {"steady": False, "flatline_n": 100000}}
    r = api.handle(req)
    assert r["ok"] and r["analysis_kind"] == "emissions"
    d = EM.analyze(df, [EM.EmissionLimit("NOx", 50.0, "mg/Nm3", 15.0, standard_name="site permit")],
                   ref_o2_pct=15.0, gwp={"CH4": 28.0})
    row = next(x for x in r["table"] if x["species"] == "NOx")
    ref = d.table[d.table.species == "NOx"].iloc[0]
    assert row["compliance_ratio"] == pytest.approx(ref["compliance_ratio"], rel=5e-3)
    assert row["standard"] == "site permit"
    assert r["co2_intensity_kg_mwh"] == pytest.approx(d.co2_intensity_kg_mwh, rel=5e-3)


def test_emissions_errors():
    base = {"analysis_kind": "emissions", "unit_type": "GT", "data": records(em_df())}
    assert "unit_type" in api.handle({**base, "unit_type": "PV"})["error"]
    assert "unknown emissions" in api.handle({**base, "emissions": {"bogus": 1}})["error"]
    r = api.handle({**base, "emissions": {"limits": [{"species": "NOx", "value": 5, "unit": "mg/Nm3", "zzz": 1}]}})
    assert not r["ok"] and "limits[0]" in r["error"]
    assert "unknown" in api.handle({"analysis_kind": "nope"})["error"]


def test_emissions_without_gwp_notes():
    df = em_df()
    df["p_el_kw"] = 2000.0 + np.random.default_rng(2).normal(0, 5, len(df))
    r = api.handle({"analysis_kind": "emissions", "unit_type": "DG", "data": records(df),
                    "options": {"steady": False, "flatline_n": 100000}})
    assert r["ok"] and any("GWP" in n for n in r["notes"])


def ef_df(n=48):
    idx = pd.date_range("2024-03-01", periods=n, freq="1h")
    return pd.DataFrame({"blowdown.flow_m3_h": 50.0, "blowdown.ph": 7.5, "blowdown.tds_mg_l": 2000.0,
                         "blowdown.oil_grease_mg_l": 3.0, "oily.flow_m3_h": 2.0, "oily.oil_grease_mg_l": 15.0}, index=idx)


def ef_req(**cfg):
    c = {"streams": [{"code": "blowdown", "stream_type": "cooling_tower_blowdown"},
                     {"code": "oily", "stream_type": "oily_water"}],
         "limits": [{"param": "ph", "kind": "range", "limit_min": 6.5, "limit_max": 8.5, "stream": "blowdown"},
                    {"param": "tds_mg_l", "kind": "max", "limit_max": 2500.0, "stream": "blowdown"},
                    {"param": "oil_grease_mg_l", "kind": "max", "limit_max": 10.0}],
         "p_el_mwh_period": 3000.0}
    c.update(cfg)
    return {"analysis_kind": "effluent", "data": records(ef_df()), "effluent": c}


def test_effluent_two_streams_and_site_summary():
    r = api.handle(ef_req())
    assert r["ok"] and [s["code"] for s in r["streams"]] == ["blowdown", "oily"]
    by = {s["code"]: s for s in r["streams"]}
    assert by["blowdown"]["status"] in ("compliant", "warning")
    assert by["oily"]["status"] == "exceeded" and by["oily"]["worst_ratio"] == pytest.approx(1.5)
    assert r["site"]["streams_exceeded"] == 1
    assert r["site"]["total_volume_m3"] == pytest.approx(by["blowdown"]["volume_m3"] + by["oily"]["volume_m3"])
    assert any(d["param"] == "oil_grease_mg_l" for d in by["oily"]["diagnoses"])
    assert {p["param"] for p in by["blowdown"]["params"]} >= {"ph", "tds_mg_l"}


def test_effluent_stream_filter_and_errors():
    r = api.handle(ef_req(streams=[{"code": "blowdown", "stream_type": "cooling_tower_blowdown"},
                                   {"code": "ghost", "stream_type": "other"}]))
    assert r["ok"] and len(r["streams"]) == 1 and any("ghost" in w for w in r["warnings"])
    assert "unique" in api.handle(ef_req(streams=[{"code": "a", "stream_type": "other"}] * 2))["error"]
    assert "at least one" in api.handle(ef_req(streams=[]))["error"]
    r = api.handle(ef_req(limits=[{"param": "nonsense", "kind": "max", "limit_max": 1}]))
    assert not r["ok"] and "nonsense" in r["error"]
    assert "unknown effluent" in api.handle(ef_req(extra=1))["error"]


def test_json_roundtrip_safe():
    import json
    json.dumps(api.handle(ef_req()), allow_nan=False)
    json.dumps(api.handle({"analysis_kind": "emissions", "unit_type": "GT", "data": records(em_df()),
                           "options": {"steady": False, "flatline_n": 100000}}), allow_nan=False)


def test_emissions_report_n_used_is_filled():
    r = api.handle({"analysis_kind": "emissions", "unit_type": "GT", "data": records(em_df()),
                    "options": {"steady": False, "flatline_n": 100000}})
    assert r["report"]["n_used"] == 60


def test_ui_page_has_env_forms():
    from pathlib import Path
    html = (Path(api.__file__).parent / "web" / "index.html").read_text(encoding="utf-8")
    for needle in ('id="kind"', "analysis_kind:'emissions'", "analysis_kind:'effluent'", "function efCard"):
        assert needle in html


@__import__("pytest").mark.skipif(__import__("sys").platform == "emscripten", reason="no sockets in Pyodide")
def test_pfd_page_served_and_has_phase4():
    import socket, threading, time, urllib.request
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    threading.Thread(target=api.serve, args=(port,), daemon=True).start(); time.sleep(0.5)
    html = urllib.request.urlopen(f"http://127.0.0.1:{port}/pfd").read().decode()
    for needle in ("pbplay", "cmpA", "waterSvg", "ppee.pfd", "parseApi"):
        assert needle in html


@__import__("pytest").mark.skipif(__import__("sys").platform == "emscripten", reason="no sockets in Pyodide")
def test_studio_page_served():
    import socket, threading, time, urllib.request
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    threading.Thread(target=api.serve, args=(port,), daemon=True).start(); time.sleep(0.5)
    html = urllib.request.urlopen(f"http://127.0.0.1:{port}/studio").read().decode()
    for needle in ("PFD Studio", "ppee.pfd", "inlet_filter"):
        assert needle in html

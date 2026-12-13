import json
import threading
import urllib.request

import pandas as pd

from powerplant import api
from test_pipeline import gt_frame

REF = {"rated_power_iso_kw": 120_000, "design_hr_iso_kj_kwh": 10_000, "dp_inlet_ref_pa": 800, "dp_exhaust_ref_pa": 1500}


def payload(idx, **kw):
    df = gt_frame(idx).drop(columns=["fuel_lhv_kj_kg"])
    rows = [[t.strftime("%Y-%m-%d %H:%M")] + [float(x) for x in r] for t, r in zip(df.index, df.values)]
    p = {"unit_type": "GT", "data": {"columns": ["timestamp"] + list(df.columns), "rows": rows},
         "static": {"fuel_lhv_kj_kg": 47500}, "reference": REF, "prices": {"fuel_per_gj": 2.0},
         "options": {"min_load": 10_000}}
    p.update(kw)
    return p


def test_single_analysis_is_json_safe():
    res = api.handle(payload(pd.date_range("2026-07-15", periods=24 * 60, freq="1min")))
    assert res["ok"] and res["mode"] == "single" and res["n_used"] > 1000
    assert 9_000 < res["summary"]["hr_corr_iso_kj_kwh"] < 12_000 and res["correction_source"] == "generic"
    json.dumps(res, allow_nan=False)


def test_periods_mode():
    res = api.handle(payload(pd.date_range("2025-01-01", "2025-03-31 23:00", freq="1h"), periods="month", options={}))
    assert res["ok"] and res["mode"] == "periods" and len(res["table"]) == 3
    assert res["table"][0]["period"].startswith("2025-01-01") and res["table"][0]["n_used"] > 600
    json.dumps(res, allow_nan=False)


def test_user_errors_are_returned_not_raised():
    idx = pd.date_range("2026-01-01", periods=100, freq="1min")
    assert "not available" in api.handle(payload(idx, unit_type="XX"))["error"]
    assert "unknown reference" in api.handle(payload(idx, reference={**REF, "oops": 1}))["error"]
    assert "unknown option" in api.handle(payload(idx, options={"foo": 1}))["error"]
    assert "first column" in api.handle(payload(idx, data={"columns": ["p"], "rows": []}))["error"]
    bad = payload(idx)
    bad["reference"] = {}
    assert api.handle(bad)["ok"] is False


@__import__("pytest").mark.skipif(__import__("sys").platform == "emscripten", reason="no sockets in Pyodide")
def test_http_server_roundtrip():
    import socket
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    t = threading.Thread(target=api.serve, args=(port,), daemon=True); t.start()
    import time; time.sleep(0.3)
    body = json.dumps(payload(pd.date_range("2026-07-15", periods=24 * 60, freq="1min"))).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}/analyze", data=body, headers={"Content-Type": "application/json"})
    out = json.loads(urllib.request.urlopen(req).read())
    assert out["ok"] and out["n_used"] > 1000


@__import__("pytest").mark.skipif(__import__("sys").platform == "emscripten", reason="no sockets in Pyodide")
def test_serve_ui_and_analyze_same_origin():
    import json, threading, urllib.request
    from http.server import HTTPServer
    import powerplant.api as api
    # start the real server on a free port in a thread
    import socket
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    th = threading.Thread(target=api.serve, args=(port,), daemon=True); th.start()
    import time; time.sleep(0.5)
    html = urllib.request.urlopen(f"http://127.0.0.1:{port}/").read().decode()
    assert "/analyze" in html and "SCHEMA" in html
    sch = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{port}/schema").read())
    assert "GT" in sch


def test_periods_min_samples_for_daily_data():
    idx = pd.date_range("2025-01-01", "2025-03-31", freq="1D")
    opts = {"min_load": 10_000}
    res = api.handle(payload(idx, periods="month", options=opts))
    assert res["ok"] and "fewer than 30" in res["table"][1]["note"]   # February has 28 daily rows
    res = api.handle(payload(idx, periods="month", options={**opts, "min_samples": 5}))
    assert res["ok"] and all(r["n_used"] > 0 for r in res["table"]) and len(res["table"]) == 3
    assert not api.handle(payload(idx, periods="month", options={"min_samples": 0}))["ok"]
    assert api.handle(payload(idx, options={**opts, "min_samples": 5}))["ok"]   # ignored in single mode

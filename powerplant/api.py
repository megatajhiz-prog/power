"""JSON request -> analysis -> JSON response (SRS 3.1 'confirm and send to analysis').

One pure function (`handle`) is the contract. It is used by the command line
(`python -m powerplant.api request.json`) and by a small stdlib HTTP server
(`python -m powerplant.api --serve 8080`, POST /analyze). No third-party web framework is needed.

Request:
  {"unit_type": "GT",
   "data": {"columns": ["timestamp", "p_el_kw", ...], "rows": [["2025-01-01 00:00", 100000, ...], ...]},
   "static": {"fuel_lhv_kj_kg": 47500},                       # optional constant columns
   "reference": {"rated_power_iso_kw": 120000, "design_hr_iso_kj_kwh": 10000, ...},   # module reference, user data
   "prices": {"fuel_per_gj": 2.0, ...},                       # optional
   "options": {"window": 30, "cv_max": 0.01, "min_load": 10000, "max_gap": 5, "flatline_n": 60, "steady": null},
   "periods": null | "day" | "month" | "year"}                # trend table instead of a single result
Timestamps are naive UTC (as produced by powerplant.ingest).
"""
from __future__ import annotations

import dataclasses
import json
import math
import sys
from typing import Any, Dict

import numpy as np
import pandas as pd

from . import ingest, pipeline
from .modules import gas_turbine as GT
from .modules.common import Prices

# unit type -> (analyze function, reference dataclass). Add other modules here as their API is wired.
ANALYZERS = {"GT": (GT.analyze, GT.GTReference)}
_OPTION_KEYS = {"window", "cv_max", "min_load", "max_gap", "flatline_n", "steady", "power_col"}


class ApiError(ValueError):
    pass


def _clean(o: Any) -> Any:
    """Make a structure JSON-safe: numpy -> python, NaN/inf -> None, Timestamps -> ISO strings."""
    if isinstance(o, dict):
        return {str(k): _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        return None if not math.isfinite(float(o)) else float(o)
    if isinstance(o, (pd.Timestamp,)):
        return o.isoformat()
    if isinstance(o, (np.bool_,)):
        return bool(o)
    return o


def _build(cls, kwargs: Dict[str, Any], what: str):
    fields = {f.name for f in dataclasses.fields(cls)} - {"curves"}
    unknown = set(kwargs) - fields
    if unknown:
        raise ApiError(f"unknown {what} key(s): {sorted(unknown)}; allowed: {sorted(fields)}")
    try:
        return cls(**kwargs)
    except TypeError as e:
        raise ApiError(f"invalid {what}: {e}")


def _frame(data: Dict[str, Any], static: Dict[str, Any]) -> pd.DataFrame:
    if not data or "columns" not in data or "rows" not in data:
        raise ApiError("data needs 'columns' and 'rows'")
    cols = list(data["columns"])
    if not cols or cols[0] != "timestamp":
        raise ApiError("the first column must be 'timestamp'")
    df, rep = ingest.from_records([dict(zip(cols, r)) for r in data["rows"]])
    if df.empty:
        raise ApiError("no valid rows after reading timestamps")
    for k, v in (static or {}).items():
        df[k] = float(v)
    return df


def handle(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Run an analysis request. Never raises for user errors: returns {"ok": False, "error": ...}."""
    try:
        ut = payload.get("unit_type")
        if ut not in ANALYZERS:
            raise ApiError(f"unit_type {ut!r} is not available; available: {sorted(ANALYZERS)}")
        analyze, ref_cls = ANALYZERS[ut]
        ref = _build(ref_cls, payload.get("reference") or {}, "reference")
        prices = _build(Prices, payload.get("prices") or {}, "prices")
        opts = payload.get("options") or {}
        bad = set(opts) - _OPTION_KEYS
        if bad:
            raise ApiError(f"unknown option(s): {sorted(bad)}")
        df = _frame(payload.get("data"), payload.get("static"))
        period = payload.get("periods")
        if period:
            table = pipeline.run_periods(df, ut, analyze, ref, prices, level=period, **opts)
            out = {"ok": True, "mode": "periods", "level": period,
                   "table": [{"period": ts.isoformat(), **row} for ts, row in table.to_dict("index").items()]}
            return _clean(out)
        r = pipeline.run(df, ut, analyze, ref, prices, **opts)
        out: Dict[str, Any] = {"ok": True, "mode": "single", "report": r.report}
        if r.result is not None:
            res = r.result
            out.update(summary=res.summary, gap=res.gap, uncertainty=res.uncertainty, diagnoses=res.diagnoses,
                       correction_source=res.correction_source, n_used=res.n_used)
        else:
            out["result"] = None
        return _clean(out)
    except ApiError as e:
        return {"ok": False, "error": str(e)}
    except Exception as e:  # noqa: BLE001 - report instead of crashing a server
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


def serve(port: int = 8080, host: str = "127.0.0.1"):
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class H(BaseHTTPRequestHandler):
        def _send(self, code, obj):
            b = json.dumps(obj, allow_nan=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def do_POST(self):  # noqa: N802
            if self.path != "/analyze":
                return self._send(404, {"ok": False, "error": "use POST /analyze"})
            try:
                n = int(self.headers.get("Content-Length", 0))
                payload = json.loads(self.rfile.read(n))
            except Exception:  # noqa: BLE001
                return self._send(400, {"ok": False, "error": "body is not valid JSON"})
            res = handle(payload)
            self._send(200 if res.get("ok") else 422, res)

        def log_message(self, *a):  # quiet
            pass

    HTTPServer((host, port), H).serve_forever()


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["--serve"]:
        serve(int(argv[1]) if len(argv) > 1 else 8080)
        return 0
    text = open(argv[0], encoding="utf-8").read() if argv and argv[0] != "-" else sys.stdin.read()
    res = handle(json.loads(text))
    print(json.dumps(res, ensure_ascii=False, indent=1, allow_nan=False))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())

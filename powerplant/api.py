"""JSON request -> analysis -> JSON response (SRS 3.1 'confirm and send to analysis').

One pure function (`handle`) is the contract. It is used by the command line
(`python -m powerplant.api request.json`) and by a small stdlib HTTP server
(`python -m powerplant.api --serve 8080`: POST /analyze, GET /schema). `--schema` prints the form schema. No third-party web framework is needed.

Request:
  {"unit_type": "GT",
   "data": {"columns": ["timestamp", "p_el_kw", ...], "rows": [["2025-01-01 00:00", 100000, ...], ...]},
   "static": {"fuel_lhv_kj_kg": 47500},                       # optional constant columns
   "reference": {"rated_power_iso_kw": 120000, "design_hr_iso_kj_kwh": 10000, ...},   # module reference, user data
   "prices": {"fuel_per_gj": 2.0, ...},                       # optional
   "options": {"min_samples": 30 (periods only), "window": 30, "cv_max": 0.01, "min_load": 10000, "max_gap": 5, "flatline_n": 60, "steady": null},
   "analysis": {"hours_per_year": 8000},                      # extra module arguments (HR only: hours_per_year, electricity_per_kwh)
   "periods": null | "day" | "month" | "year"}                # trend table instead of a single result
unit_type: GT, ST, CC, HR (HRSG), DG, GE, SE, PV. `reference` may be empty for HR and PV (module defaults).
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

from dataclasses import MISSING, dataclass, field
from typing import List, Optional, Tuple

from . import ingest, pipeline
from .modules import combined_cycle as CC
from .modules import diesel as DG
from .modules import expanders as EX
from .modules import gas_turbine as GT
from .modules import hrsg as HR
from .modules import photovoltaic as PV
from .modules import steam_plant as STP
from .modules.common import PartLoadCurve, Prices
from .variables import variables_for


@dataclass
class Entry:
    label: str
    analyze: Any
    ref_cls: Any
    required_cols: List[str]
    ref_optional: bool = False            # the module runs with an all-default reference
    extra_kwargs: Tuple[str, ...] = ()    # analysis arguments besides reference and prices
    power_col: Optional[str] = None


ANALYZERS = {
    "GT": Entry("Gas turbine", GT.analyze, GT.GTReference, list(GT.RELEVANT_COLS)),
    "ST": Entry("Steam plant", STP.analyze, STP.STReference, list(STP.REQUIRED)),
    "CC": Entry("Combined cycle", CC.analyze, CC.CCReference, list(CC.REQUIRED)),
    "HR": Entry("HRSG / waste-heat recovery", HR.analyze, HR.HRSGReference, list(HR.REQUIRED), True,
                ("hours_per_year", "electricity_per_kwh")),
    "DG": Entry("Diesel generator", DG.analyze, DG.DGReference, list(DG.REQUIRED)),
    "GE": Entry("Gas expander", EX.analyze_ge, EX.ExpanderReference, list(EX.GE_REQUIRED)),
    "SE": Entry("Steam expander", EX.analyze_se, EX.ExpanderReference, list(EX.SE_REQUIRED)),
    "PV": Entry("Solar PV", PV.analyze, PV.PVReference, list(PV.REQUIRED), True),
}
for _k, _e in ANALYZERS.items():
    _e.power_col = pipeline.DEFAULT_POWER_COL.get(_k)
_OPTION_KEYS = {"window", "cv_max", "min_load", "max_gap", "flatline_n", "steady", "power_col", "min_samples"}
_NOT_SETTABLE = {"curves", "gas"}     # module-internal curve objects: the module default is used

REFERENCE_HELP = {
    # GT
    "rated_power_iso_kw": "ISO-rated power (kW)", "design_hr_iso_kj_kwh": "Design heat rate at ISO, full load (kJ/kWh)",
    "baseline_hr_iso_kj_kwh": "Best verified heat rate after last overhaul (kJ/kWh)", "baseline_power_iso_kw": "Best verified ISO power (kW)",
    "dp_inlet_ref_pa": "Design inlet pressure loss (Pa)", "dp_exhaust_ref_pa": "Design exhaust pressure loss (Pa)",
    "eta_comp_ref": "Design compressor isentropic efficiency (0-1)",
    # ST
    "rated_net_power_kw": "Rated net power (kW)", "design_hr_net_kj_kwh": "Design net heat rate (kJ/kWh)",
    "design_boiler_eff": "Design boiler efficiency, LHV basis (0-1)", "t_cw_in_design_c": "Design cooling-water inlet (degC)",
    "cw_rise_design_c": "Design cooling-water rise (K)", "ttd_design_c": "Design condenser TTD (K)", "o2_ref_pct": "Reference flue O2 (%)",
    "t_flue_ref_c": "Reference flue temperature (degC)", "radiation_loss_frac": "Boiler radiation loss (fraction)",
    "eta_hp_ref": "Reference HP turbine efficiency (0-1)", "aux_frac_ref": "Design auxiliary / gross power (0-1)",
    "design_steam_flow_kg_s": "Design steam flow (kg/s)", "reheat_flow_frac": "Assumption: reheat flow fraction",
    "lp_flow_frac": "Assumption: LP flow fraction", "eta_lp_est": "Assumption: LP efficiency", "fuel": "Fuel (natural_gas only for the indirect method)",
    # CC
    "rated_net_power_iso_kw": "Rated net power at ISO (kW)", "design_hr_net_iso_kj_kwh": "Design net heat rate at ISO (kJ/kWh)",
    "eta_bottoming_ref": "Reference bottoming-cycle efficiency (0-1)", "t_stack_ref_c": "Reference stack temperature (degC)",
    "p_cond_ref_kpa": "Reference condenser pressure (kPa abs)", "gt_loss_frac": "Assumed GT heat loss (fraction)",
    # HRSG
    "pinch_design_c": "Design pinch (K)", "approach_design_c": "Design economiser approach (K)", "acid_margin_min_c": "Required margin above acid dew point (K)",
    "dp_gas_design_pa": "Design gas-side pressure drop (Pa)", "steam_cycle_eta": "Incremental steam-cycle efficiency (0-1) - needed for a power estimate",
    "balance_ok_range": "Accepted steam/gas heat ratio [low, high]", "t_amb_default_c": "Ambient temperature when not measured (degC)",
    # DG
    "rated_power_kw": "Rated power (kW)", "sfc_ref_g_kwh": "OEM specific fuel consumption at rated load (g/kWh)", "t_ref_c": "Reference ambient (degC)",
    "derate_per_k": "Relative power loss per K above reference", "sfc_per_k": "Relative SFC rise per K above reference",
    "other_loss_frac": "Radiation and oil-cooler loss (fraction of fuel heat)", "t_stack_min_c": "Lowest allowed exhaust temperature (degC)",
    "hx_effectiveness": "Heat-recovery exchanger effectiveness (0-1)", "boiler_eff": "Efficiency of the boiler the recovered heat displaces (0-1)",
    "exh_spread_max_c": "Cylinder exhaust spread alarm (K)", "t_charge_ref_c": "Reference charge-air temperature (degC)",
    "pr_charge_ref": "Reference charge-air pressure ratio", "lube_ref_g_kwh": "Reference lube-oil consumption (g/kWh)",
    "part_load": "Part-load SFC (or heat-rate) factor curve: {load:[..], factor:[..]}",
    # expanders
    "eta_is_ref": "Design / best verified isentropic efficiency (0-1)", "eta_mech": "Mechanical x generator efficiency (0-1)",
    "mech_range": "Accepted shaft/enthalpy-drop ratio [low, high]", "hydrate_margin_min_c": "Required outlet margin above hydrate temperature (K)",
    "x_min": "Minimum outlet steam quality (0-1)", "eta_tol": "Reported efficiency shortfall (0-1)",
    # PV
    "pr_ref_tc": "Temperature-corrected reference performance ratio (0-1)", "pr_source": "Source of the reference PR (text)",
    "gamma_pct_c": "Power temperature coefficient (%/degC)", "noct_c": "NOCT (degC)", "g_min_w_m2": "Minimum irradiance used (W/m2)",
    "dt_h": "Sampling interval (h); empty = inferred", "pr_tol": "Reported PR shortfall", "inverter_eff_min": "Inverter efficiency alarm (0-1)",
    "soiling_alarm": "Soiling loss that calls for cleaning (fraction)", "availability_min_pct": "Minimum availability (%)",
    "t_mod_excess_c": "Module temperature excess flagged (K)", "unexplained_alarm": "Unexplained loss alarm (fraction)",
    "annual_poa_kwh_m2": "Annual plane-of-array irradiation (kWh/m2) for the annual value",
}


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


def _kind(f) -> str:
    h = str(f.type)
    if f.name == "part_load" or "PartLoadCurve" in h:
        return "curve"
    if "tuple" in h.lower():
        return "range"
    if "str" in h and "float" not in h:
        return "text"
    return "number"


def _curve(v) -> PartLoadCurve:
    try:
        load, factor = np.asarray(v["load"], float), np.asarray(v["factor"], float)
    except Exception:  # noqa: BLE001
        raise ApiError("part_load needs {'load': [...], 'factor': [...]}")
    if load.ndim != 1 or len(load) < 2 or len(load) != len(factor) or np.any(np.diff(load) <= 0):
        raise ApiError("part_load: load must be increasing, same length as factor, at least 2 points")
    return PartLoadCurve(load, factor, source="user")


def _coerce(f, v):
    k = _kind(f)
    if v is None:
        return None
    try:
        if k == "curve":
            return _curve(v)
        if k == "range":
            lo, hi = v
            return (float(lo), float(hi))
        if k == "text":
            return str(v)
        return float(v)
    except ApiError:
        raise
    except Exception:  # noqa: BLE001
        raise ApiError(f"reference field '{f.name}' has an invalid value: {v!r}")


def _fields(cls):
    return [f for f in dataclasses.fields(cls) if f.name not in _NOT_SETTABLE]


def _is_required(f) -> bool:
    return f.default is MISSING and f.default_factory is MISSING


def _build(cls, kwargs: Dict[str, Any], what: str):
    fl = {f.name: f for f in _fields(cls)}
    bad = [k for k in kwargs if k in _NOT_SETTABLE]
    if bad:
        raise ApiError(f"{what} field(s) {bad} cannot be set through the API (the module default is used)")
    unknown = set(kwargs) - set(fl)
    if unknown:
        raise ApiError(f"unknown {what} key(s): {sorted(unknown)}; allowed: {sorted(fl)}")
    missing = [n for n, f in fl.items() if _is_required(f) and kwargs.get(n) is None]
    if missing:
        raise ApiError(f"{what} is missing required value(s): {missing}")
    return cls(**{k: _coerce(fl[k], v) for k, v in kwargs.items()})


def _default(f):
    if f.default is not MISSING:
        v = f.default
    elif f.default_factory is not MISSING:
        v = f.default_factory()
    else:
        return None
    if isinstance(v, PartLoadCurve):
        return {"load": [float(x) for x in v.load], "factor": [float(x) for x in v.factor]}
    if isinstance(v, tuple):
        return list(v)
    return v


def schema() -> Dict[str, Any]:
    """Everything a form needs: reference fields, required data columns, catalogue variables, extra arguments."""
    out = {}
    for ut, e in ANALYZERS.items():
        vm = {v.name: v for v in variables_for(ut)}
        out[ut] = {
            "label": e.label,
            "reference_required": not e.ref_optional,
            "reference": [{"name": f.name, "kind": _kind(f), "required": _is_required(f), "default": _default(f),
                           "help": REFERENCE_HELP.get(f.name, "")} for f in _fields(e.ref_cls)],
            "required_columns": e.required_cols,
            # constants that may be given once instead of a column (fuel heating value, installed PV power, ...)
            "constant_ok": [c for c in e.required_cols if c in vm and (vm[c].category == "static" or c == "fuel_lhv_kj_kg")],
            "variables": [{"name": v.name, "desc": v.description, "unit": v.unit, "category": v.category,
                           "required": v.required} for v in variables_for(ut)],
            "extra_kwargs": list(e.extra_kwargs),
            "power_col": e.power_col,
            "steady_default": pipeline.DEFAULT_STEADY.get(ut, "auto"),
        }
    return out


def _result_dict(res) -> Dict[str, Any]:
    d: Dict[str, Any] = {"summary": pipeline.result_summary(res), "n_used": pipeline.result_n(res)}
    for f in dataclasses.fields(res):
        if f.name in ("samples", "indices", "summary", "n_used", "n_samples"):
            continue
        d[f.name] = getattr(res, f.name)
    return d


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
        kind = payload.get("analysis_kind")
        if kind in ("emissions", "effluent"):
            from . import api_env
            try:
                return _clean(getattr(api_env, kind)(payload, _frame))
            except api_env.EnvError as err:
                raise ApiError(str(err))
        if kind not in (None, "efficiency"):
            raise ApiError(f"analysis_kind {kind!r} unknown; use efficiency, emissions or effluent")
        ut = payload.get("unit_type")
        if ut not in ANALYZERS:
            raise ApiError(f"unit_type {ut!r} is not available; available: {sorted(ANALYZERS)}")
        e = ANALYZERS[ut]
        ref_in = payload.get("reference") or {}
        ref = _build(e.ref_cls, ref_in, "reference") if (ref_in or not e.ref_optional) else None
        prices = _build(Prices, payload.get("prices") or {}, "prices")
        opts = payload.get("options") or {}
        bad = set(opts) - _OPTION_KEYS
        if bad:
            raise ApiError(f"unknown option(s): {sorted(bad)}")
        min_samples = opts.pop("min_samples", None)
        opts = dict(opts)
        if min_samples is not None:
            try:
                min_samples = int(min_samples)
            except (TypeError, ValueError):
                raise ApiError("options.min_samples must be an integer")
            if min_samples < 1:
                raise ApiError("options.min_samples must be >= 1")
        extra = payload.get("analysis") or {}
        bad = set(extra) - set(e.extra_kwargs)
        if bad:
            raise ApiError(f"unknown analysis argument(s) for {ut}: {sorted(bad)}; allowed: {list(e.extra_kwargs)}")
        extra = {k: float(v) for k, v in extra.items()}
        df = _frame(payload.get("data"), payload.get("static"))
        period = payload.get("periods")
        if period:
            table = pipeline.run_periods(df, ut, e.analyze, ref, prices, level=period, **({"min_samples": min_samples} if min_samples else {}), **opts, **extra)
            out = {"ok": True, "mode": "periods", "unit_type": ut, "level": period,
                   "table": [{"period": ts.isoformat(), **row} for ts, row in table.to_dict("index").items()]}
            return _clean(out)
        r = pipeline.run(df, ut, e.analyze, ref, prices, **opts, **extra)
        out: Dict[str, Any] = {"ok": True, "mode": "single", "unit_type": ut, "report": r.report}
        if r.result is not None:
            out.update(_result_dict(r.result))
        else:
            out["result"] = None
        return _clean(out)
    except ApiError as err:
        return {"ok": False, "error": str(err)}
    except Exception as err:  # noqa: BLE001 - report instead of crashing a server
        return {"ok": False, "error": f"{type(err).__name__}: {err}"}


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

        def do_GET(self):  # noqa: N802
            if self.path in ("/", "/index.html", "/pfd", "/studio"):
                from pathlib import Path
                b = (Path(__file__).parent / "web" / {"/pfd": "pfd.html", "/studio": "studio.html"}.get(self.path, "index.html")).read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                return self.wfile.write(b)
            if self.path != "/schema":
                return self._send(404, {"ok": False, "error": "use GET / (UI), GET /schema or POST /analyze"})
            self._send(200, _clean(schema()))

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
    if argv[:1] == ["--schema"]:
        print(json.dumps(_clean(schema()), ensure_ascii=False, indent=1, allow_nan=False))
        return 0
    if argv[:1] == ["--serve"]:
        serve(int(argv[1]) if len(argv) > 1 else 8080)
        return 0
    text = open(argv[0], encoding="utf-8").read() if argv and argv[0] != "-" else sys.stdin.read()
    res = handle(json.loads(text))
    print(json.dumps(res, ensure_ascii=False, indent=1, allow_nan=False))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())

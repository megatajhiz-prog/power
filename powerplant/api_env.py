"""API handlers for the atmospheric-emission and effluent analyses (SRS 8-A, 8-B).

Request (JSON), `analysis_kind` selects the handler:

emissions   {"analysis_kind": "emissions", "unit_type": "GT|ST|CC|HR|DG", "data": {...}, "static": {...},
             "emissions": {"limits": [{"species","value","unit","ref_o2_pct","averaging","standard_name"}],
                           "ref_o2_pct", "fuel", "annual_hours", "gwp": {"CH4": ..}, "gas_is_wet", "h2o_frac",
                           "flow_rel_u", "emission_factors_kg_gj": {"CO2": ..}},
             "options": {pipeline options}}

effluent    {"analysis_kind": "effluent", "data": {"columns": ["timestamp", "<stream>.<param>", ...], "rows": ...},
             "effluent": {"streams": [{"code","stream_type","destination","receiving_temp_c","recoverable_frac"}],
                          "limits": [{"param","kind","limit_max","limit_min","destination","standard_name","stream"?}],
                          "warn_at": 0.9, "p_el_mwh_period": <MWh of the same period>}}
            Column names carry the stream code before a dot, e.g. "blowdown.flow_m3_h", "blowdown.ph".

No limit and no GWP is built in: the user supplies them.
"""
from __future__ import annotations

from typing import Any, Dict, List

import pandas as pd

from . import pipeline
from .modules import effluent as EF
from .modules import emissions as EM

EMISSION_UNITS = ("GT", "ST", "CC", "HR", "DG")
_EM_KWARGS = {"ref_o2_pct": float, "fuel": str, "annual_hours": float, "gas_is_wet": bool, "h2o_frac": float,
              "flow_rel_u": float, "o2_col": str, "power_col": str}


class EnvError(ValueError):
    pass


def _limits(cls, items, what):
    out = []
    for i, it in enumerate(items or []):
        if not isinstance(it, dict):
            raise EnvError(f"{what}[{i}] must be an object")
        d = dict(it)
        d.pop("stream", None)
        try:
            out.append(cls(**d))
        except TypeError as e:
            raise EnvError(f"{what}[{i}]: {e}")
        except (KeyError, ValueError) as e:
            raise EnvError(f"{what}[{i}]: {e.args[0] if e.args else e}")
    return out


def emissions(payload: Dict[str, Any], frame_fn) -> Dict[str, Any]:
    ut = payload.get("unit_type")
    if ut not in EMISSION_UNITS:
        raise EnvError(f"emissions need unit_type in {list(EMISSION_UNITS)}")
    cfg = payload.get("emissions") or {}
    bad = set(cfg) - set(_EM_KWARGS) - {"limits", "gwp", "emission_factors_kg_gj"}
    if bad:
        raise EnvError(f"unknown emissions argument(s): {sorted(bad)}")
    kw: Dict[str, Any] = {}
    for k, typ in _EM_KWARGS.items():
        if cfg.get(k) is not None:
            kw[k] = typ(cfg[k])
    for k in ("gwp", "emission_factors_kg_gj"):
        if cfg.get(k):
            kw[k] = {str(a): float(b) for a, b in cfg[k].items()}
    limits = _limits(EM.EmissionLimit, cfg.get("limits"), "limits")
    kw.setdefault("power_col", pipeline.DEFAULT_POWER_COL.get(ut, "p_el_kw"))
    opts = payload.get("options") or {}
    df = frame_fn(payload.get("data"), payload.get("static"))
    r = pipeline.run(df, ut, EM.analyze, limits, **opts, **kw)
    out: Dict[str, Any] = {"ok": True, "mode": "single", "analysis_kind": "emissions", "unit_type": ut, "report": r.report}
    if r.result is not None:
        res = r.result
        out.update({"table": res.table.to_dict("records"), "co2_intensity_kg_mwh": res.co2_intensity_kg_mwh,
                    "co2eq_intensity_kg_mwh": res.co2eq_intensity_kg_mwh, "notes": res.notes,
                    "diagnoses": res.diagnoses})
    else:
        out["result"] = None
    return out


def effluent(payload: Dict[str, Any], frame_fn) -> Dict[str, Any]:
    cfg = payload.get("effluent") or {}
    bad = set(cfg) - {"streams", "limits", "warn_at", "p_el_mwh_period"}
    if bad:
        raise EnvError(f"unknown effluent argument(s): {sorted(bad)}")
    streams = cfg.get("streams") or []
    if not streams:
        raise EnvError("effluent.streams needs at least one stream")
    specs: List[EF.StreamSpec] = []
    for i, s in enumerate(streams):
        try:
            specs.append(EF.StreamSpec(**s))
        except TypeError as e:
            raise EnvError(f"streams[{i}]: {e}")
    if len({s.code for s in specs}) != len(specs):
        raise EnvError("stream codes must be unique")
    raw = cfg.get("limits") or []
    df = frame_fn(payload.get("data"), None)
    warn_at = float(cfg.get("warn_at", 0.9))
    results, out_streams, warnings = [], [], []
    for spec in specs:
        pre = spec.code + "."
        cols = [c for c in df.columns if c.startswith(pre)]
        if not cols:
            warnings.append(f"stream '{spec.code}': no columns with prefix '{pre}'")
            continue
        sub = df[cols].rename(columns=lambda c: c[len(pre):]).dropna(how="all")
        mine = [x for x in raw if x.get("stream") in (None, spec.code)]
        lims = _limits(EF.EffluentLimit, mine, "limits")
        try:
            res = EF.analyze_stream(sub, spec, lims, warn_at=warn_at)
        except (KeyError, ValueError) as e:
            warnings.append(f"stream '{spec.code}': {e.args[0] if e.args else e}")
            continue
        results.append(res)
        out_streams.append({"code": res.code, "stream_type": res.stream_type, "n_samples": res.n_samples,
                            "hours": res.hours, "volume_m3": res.volume_m3, "mean_flow_m3_h": res.mean_flow_m3_h,
                            "params": res.params.to_dict("records"),
                            "thermal_load_kw": res.thermal_load_kw, "reuse_potential_m3": res.reuse_potential_m3,
                            "worst_ratio": res.worst_ratio, "mean_ratio": res.mean_ratio, "status": res.status,
                            "diagnoses": res.diagnoses})
    out: Dict[str, Any] = {"ok": True, "mode": "single", "analysis_kind": "effluent", "streams": out_streams,
                           "warnings": warnings}
    if results:
        out["site"] = EF.site_summary(results, float(cfg.get("p_el_mwh_period") or 0.0))
    return out

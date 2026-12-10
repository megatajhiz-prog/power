"""Build the files the Pyodide spike needs (run from anywhere with the normal Python environment):

    python spikes/pyodide/build_bundle.py

Writes to spikes/pyodide/dist/:
  powerplant_bundle.zip   package + tests, unpacked into Pyodide's virtual file system
  sample_request.json     a one-month 1-minute GT request (about 43 k rows)
  golden.json             the response of the real Python for that request (the reference answer)
"""
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "dist"
sys.path.insert(0, str(ROOT))


def sample_request(days: int = 30) -> dict:
    rng = np.random.default_rng(42)
    idx = pd.date_range("2024-01-01", periods=days * 1440, freq="1min")
    n = len(idx)
    load = 0.85 + 0.1 * np.sin(np.arange(n) / 1440 * 2 * np.pi) + rng.normal(0, 0.01, n)
    t_amb = 15 + 8 * np.sin(np.arange(n) / 1440 * 2 * np.pi - 1.5) + rng.normal(0, 0.2, n)
    p = 120000 * load * (1 - 0.006 * (t_amb - 15))
    fuel = p / 0.36 / 47500 + rng.normal(0, 0.01, n)
    df = pd.DataFrame({"p_el_kw": p, "t_amb_c": t_amb, "p_amb_kpa": 101.3 + rng.normal(0, 0.05, n),
                       "fuel_flow_kg_s": fuel}, index=idx)
    rows = [[t.strftime("%Y-%m-%d %H:%M:%S")] + [round(float(v), 4) for v in r] for t, r in zip(df.index, df.to_numpy())]
    return {"unit_type": "GT", "data": {"columns": ["timestamp"] + list(df.columns), "rows": rows},
            "static": {"fuel_lhv_kj_kg": 47500.0},
            "reference": {"rated_power_iso_kw": 120000.0, "design_hr_iso_kj_kwh": 10000.0,
                          "dp_inlet_ref_pa": 800.0, "dp_exhaust_ref_pa": 1500.0},
            "prices": {"fuel_per_gj": 2.0}, "options": {"min_load": 10000.0}, "periods": "day"}


def main() -> None:
    OUT.mkdir(exist_ok=True)
    with zipfile.ZipFile(OUT / "powerplant_bundle.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for folder in ("powerplant", "tests"):
            for f in sorted((ROOT / folder).rglob("*")):
                if f.is_file() and "__pycache__" not in f.parts and f.suffix != ".pyc":
                    z.write(f, f.relative_to(ROOT).as_posix())
    req = sample_request()
    (OUT / "sample_request.json").write_text(json.dumps(req), encoding="utf-8")
    from powerplant import api
    resp = api.handle(req)
    (OUT / "golden.json").write_text(json.dumps(resp), encoding="utf-8")
    print("bundle %.0f KB, request %.1f MB, ok=%s, periods rows=%s" % (
        (OUT / "powerplant_bundle.zip").stat().st_size / 1024, (OUT / "sample_request.json").stat().st_size / 1e6,
        resp.get("ok"), len(resp.get("table", []))))


if __name__ == "__main__":
    main()

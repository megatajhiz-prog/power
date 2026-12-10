// Headless Pyodide spike. Usage (needs Node 18+ and internet for the first run):
//   python spikes/pyodide/build_bundle.py
//   cd spikes/pyodide && npm install pyodide && node run_node.mjs
// Prints a JSON report: load/import/analysis timings, memory, golden comparison, and the repo's own test suite run inside Pyodide.
import { loadPyodide } from "pyodide";
import { readFileSync } from "node:fs";

const D = new URL("./dist/", import.meta.url);
const t0 = performance.now();
const lap = () => Math.round(performance.now() - t0);
const report = { pyodide_version: null, ms: {}, memory_mb: {} };
const mb = (n) => Math.round(n / 1048576);

function close(a, b, path, bad, tol = 1e-6) {
  if (typeof a === "number" && typeof b === "number") {
    if (!(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)))) bad.push(`${path}: ${a} vs ${b}`);
  } else if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) bad.push(`${path}: length ${a.length} vs ${b.length}`);
    else a.forEach((x, i) => close(x, b[i], `${path}[${i}]`, bad, tol));
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) bad.push(`${path}: keys ${ka.length} vs ${kb.length}`);
    for (const k of ka) k in b ? close(a[k], b[k], `${path}.${k}`, bad, tol) : bad.push(`${path}.${k} missing`);
  } else if (a !== b) bad.push(`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}

const py = await loadPyodide();
report.pyodide_version = py.version;
report.ms.load_runtime = lap();

await py.loadPackage(["numpy", "pandas", "scipy", "pytest"]);
report.ms.load_packages = lap();
report.pandas_numpy_scipy = py.runPython("import numpy,pandas,scipy;f'{pandas.__version__} {numpy.__version__} {scipy.__version__}'");

py.unpackArchive(readFileSync(new URL("powerplant_bundle.zip", D)), "zip", { extractDir: "/work" });
py.runPython(`
import sys, json
sys.path.insert(0, '/work')
from powerplant import api
def run(s):
    return json.dumps(api.handle(json.loads(s)))
`);
report.ms.import_package = lap();

const reqText = readFileSync(new URL("sample_request.json", D), "utf8");
report.request_mb = +(reqText.length / 1e6).toFixed(2);
const run = py.globals.get("run");
const a0 = performance.now();
const outText = run(reqText);
report.ms.analyze_30days_1min_per_day = Math.round(performance.now() - a0);
const got = JSON.parse(outText), golden = JSON.parse(readFileSync(new URL("golden.json", D), "utf8"));
const bad = [];
close(got, golden, "$", bad);
report.golden = { ok: got.ok, rows: got.table?.length, mismatches: bad.length, first_mismatches: bad.slice(0, 10) };
report.memory_mb = { wasm_heap: mb(py._module.HEAPU8.byteLength), node_rss: mb(process.memoryUsage().rss) };

py.runPython("import os; os.chdir('/work')");
const rc = py.runPython("import pytest; int(pytest.main(['-q', '--no-header', '-p', 'no:cacheprovider', 'tests']))");
report.ms.total = lap();
report.pytest_exit_code = rc;
console.log("\n=== SPIKE REPORT ===\n" + JSON.stringify(report, null, 2));
process.exit(rc === 0 && bad.length === 0 ? 0 : 1);

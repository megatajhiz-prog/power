// Web Worker for the browser spike: loads Pyodide from the CDN, unpacks dist/powerplant_bundle.zip, runs the sample request.
importScripts("https://cdn.jsdelivr.net/pyodide/v0.28.0/full/pyodide.js");
const post = (m) => postMessage(m);
onmessage = async () => {
  const t0 = performance.now(), lap = () => Math.round(performance.now() - t0), ms = {};
  try {
    const py = await loadPyodide();
    ms.load_runtime = lap(); post({ log: "runtime loaded " + py.version });
    await py.loadPackage(["numpy", "pandas", "scipy", "pytest"]);
    ms.load_packages = lap(); post({ log: "packages loaded" });
    const zip = new Uint8Array(await (await fetch("dist/powerplant_bundle.zip")).arrayBuffer());
    py.unpackArchive(zip, "zip", { extractDir: "/work" });
    py.runPython("import sys,json\nsys.path.insert(0,'/work')\nfrom powerplant import api\ndef run(s):\n    return json.dumps(api.handle(json.loads(s)))");
    ms.import_package = lap();
    const reqText = await (await fetch("dist/sample_request.json")).text();
    const golden = await (await fetch("dist/golden.json")).json();
    const a0 = performance.now();
    const got = JSON.parse(py.globals.get("run")(reqText));
    ms.analyze_30days_1min_per_day = Math.round(performance.now() - a0);
    const g = golden.table, r = got.table;
    let maxrel = 0;
    for (let i = 0; i < Math.min(g.length, r.length); i++) for (const k of ["p_el_kw", "eta_th", "hr_kj_kwh"]) {
      const a = g[i][k], b = r[i][k]; if (typeof a === "number") maxrel = Math.max(maxrel, Math.abs(a - b) / Math.max(1, Math.abs(a)));
    }
    post({ done: { pyodide: py.version, ms, rows: [g.length, r.length], max_rel_diff_main_indices: maxrel,
      wasm_heap_mb: Math.round(py._module.HEAPU8.byteLength / 1048576) } });
  } catch (e) { post({ error: String(e) }); }
};

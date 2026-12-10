# Phase 0: Pyodide spike

Question: can this repo's Python package run inside Pyodide (no server), fast enough and with the same answers?

1. `python spikes/pyodide/build_bundle.py` writes `dist/` (bundle zip, a 30-day 1-minute GT request, and the golden answer from real Python).
2. `cd spikes/pyodide && npm install && node run_node.mjs` (Node 18+, internet) runs it headless and prints a report:
   timings (runtime load, package load, import, one 30-day analysis), memory, golden mismatches (tolerance 1e-6), and the repo's own test suite inside Pyodide (socket-based tests are skipped there).
3. Browser check: `python -m http.server 8000` in this folder, open `http://localhost:8000/index.html` (same report, from a Web Worker).

Decide with the numbers: acceptable if golden mismatches = 0, pytest exit code 0, and the load + analysis times fit the product (target to be set by the owner).
Known risk: the local Python uses pandas 3.x; Pyodide ships its own pandas version, so pytest failures here are the early warning.
Status: written and the bundle builds, but NOT yet run in Pyodide (the authoring environment had no package access).

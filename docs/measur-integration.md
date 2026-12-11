# Integrating the plant efficiency system into MEASUR (design)

Status: proposal, based on a read of `ORNL-AMO/AMO-Tools-Desktop` at commit `e2d92d1` (v1.10.0, Angular 20, Electron, IndexedDB).
Nothing here has been built inside MEASUR yet. Items marked **verify** were not tested.

## What MEASUR looks like (from its own docs)
* Angular 20 app, shipped as web app and Electron desktop app. Calculations live in `measur-tools-suite` (C++ compiled to WebAssembly); Angular code reaches it only through `src/app/tools-suite-api/`.
* Persistence is IndexedDB (`src/app/indexedDb/`, store list and `version: 11` in `dbConfig.ts`). Desktop backups are written by `src/app/electron/automatic-backup.service.ts`, which reads each IndexedDB service.
* A module = routing file (`<M>_MAIN_VIEWS`, gated views, `<m>Routes`), a resolver on `:id`, one routed component per tab, an entry in `ROUTED_ASSESSMENTS` (`src/app/dashboard/routed-assessment-tabs.ts`), and an `AssessmentType`. `docs/architecture/main-tab-routing.md` is the standard to follow; Process Cooling is the reference module (use functional `ResolveFn`, not the class style).
* License: `package.json` says MIT; the `LICENSE` file is a UT-Battelle permissive text. **verify with whoever owns the legal side before copying code in either direction.**

## Decision taken: navigation only, our storage design, hybrid delivery
1. **Navigation only.** MEASUR provides the shell: dashboard card, routes, banner tabs, settings/units. Our UI and calculations are not merged into MEASUR's existing modules.
2. **Our storage design, recoverable.** See "Persistence" below.
3. **Hybrid delivery.** UI first in MEASUR (Angular), calculations behind one adapter, engines swappable.

## Architecture
```
Angular module  power-plant (new, lazy)            <- MEASUR repo
  routed tabs: baseline | analysis | emissions | effluent | pfd | report
  PowerPlantEngine (interface)                      <- the only place that calls a calculator
      ├─ HttpEngine      -> python -m powerplant.api --serve   (phase 1, dev/desktop with Python)
      ├─ PyodideEngine   -> same Python package in a Web Worker (phase 2, web + desktop, no server)  verify
      └─ TsEngine        -> per-module TypeScript ports (phase 3, only where worth it)
```
The adapter is the existing JSON contract: `POST /analyze` request/response and `GET /schema` (reference-form schema for 8 unit types, emissions, effluent). The Angular forms are generated from `/schema`, as the prototype page already does, so adding a unit does not need UI code.

Why not the sidecar alone: the web build of MEASUR cannot start a Python process, and bundling Python into Electron adds an installer, antivirus and update burden. Why Pyodide is the likely end state: our package is pandas/numpy/scipy only and runs unchanged; Pyodide ships those. **verify:** bundle size (tens of MB), first-load time, memory with 1 s data over a year, and that CSP/Electron `file://` loading allows the worker and `.wasm`. This is a one-day spike and decides phase 2.

Not through `tools-suite-api`: MEASUR's rule is that calculations go through the C++ suite. Our engine is deliberately a second backend; this needs the maintainers' agreement (ADR in their repo) or the module stays an optional/side feature.

## Phases
| Phase | Deliverable | Done when |
|---|---|---|
| 0 | Spike: Pyodide loads `powerplant` and passes our API tests in a browser; measure size/time. Harness in `spikes/pyodide/` (written; **not yet run**, results to be recorded here) | numbers recorded here |
| 1 | `power-plant` Angular module with routes, banner, dashboard card; `HttpEngine`; schema-driven forms; data entry (manual/Excel/online) ported from the prototype; result viewer. **Status:** framework-free `measur-module/core/` done and tested (13 tests incl. the real Python service); Angular layer in `measur-module/angular/` written but never compiled; only the analysis tab exists | analysis of a GT file end to end inside MEASUR |
| 2 | `PyodideEngine`; offline operation; emissions and effluent tabs | same flow with no server running |
| 3 | PFD tab (SVG editor, playback, comparison, water Sankey) ported to Angular; report tab; MEASUR report rollup entry | PFD saved/restored via persistence layer |
| 4 | Optional TS ports of hot paths; OPC UA/MQTT through an Electron-side bridge (browsers cannot speak OPC UA) | |

## Persistence (ours, recoverable)
**Changed from the first draft:** the module uses its own IndexedDB database `power-plant` instead of adding stores to MEASUR's `dbConfig.ts`. This leaves MEASUR's schema version, reset and backup code untouched (the export bundle is the recovery path; hooking MEASUR's automatic backup is optional later). Stores:
* `powerPlants`: plant/unit definition, reference values, limits, settings. Mirrors our SQL tables so server mode and desktop share a model.
* `powerPlantSeries`: ingested time series, chunked by plant and month (a 1 s year is ~31 M rows; never one record).
* `powerPlantPfds`, `powerPlantPfdVersions`: diagram JSON `ppee.pfd/0.1` and its versions (the prototype's undo/version model).
* `powerPlantResults`: last analysis responses, keyed by request hash.

Recovery, in order of strength:
1. **Snapshots:** every save keeps a ring of the last N versions per plant/PFD (already modelled for PFDs).
2. **Export/import bundle** `*.ppee.json`: `{schema_version, exported_at, plants, pfds, versions, reference, limits}`; series optional (large) as separate `.csv/.parquet`-less chunked files. Import validates `schema_version`, never overwrites without a choice (replace / keep both).
3. **Desktop backup:** register the new stores in `automatic-backup.service.ts` so they travel with MEASUR's own backups, and in the delete-all / reset paths (otherwise "reset" leaves orphans).
Data shape rule from MEASUR's docs: trace create, edit, duplicate, delete, import, export, backup and reset for every store.

## Open questions for the owner
1. Is this meant to be contributed to ORNL-AMO upstream, or to live in a fork/private build? (Changes the license, ADR and review path.)
2. Target: web, Electron, or both? Decides how soon Pyodide is needed.
3. Where do OPC UA/MQTT run in a MEASUR deployment (Electron main process only)?
4. Units: MEASUR has its own imperial/metric settings; our modules are SI. Convert at the adapter, never in forms.
5. Language: MEASUR UI is English with i18n; our UI is Persian (RTL). Needs the i18n route and RTL review.


## Baseline tab (data entry) - status
- Core (`core/dataset.ts`, tested): Excel grid -> table (raw serial dates, no time-zone shift), manual grid -> series with per-cell errors, sort/de-duplicate, summary (span, median step, irregular flag, missing/min/max), date-range filter, merge, online config (default 1 s, minimum 100 ms) and a bounded `LiveBuffer`.
- Datasets are stored in their own IndexedDB store `powerPlantDatasets`; the backup bundle is now schema 2 (`datasets`); schema-1 files still import.
- Analysis tab now takes its data from the chosen dataset (no more paste box). Tabs read the plant by route id and write with `patchPlantForm`, so they cannot overwrite each other's fields.
- Not done: live connection needs the desktop `LiveBridge` (no implementation yet); Jalali dates; resampling/merge UI; the Angular templates are unchecked (class code was type-checked only against hand-written stubs).

## Emissions and effluent tabs - status
- Core `core/env.ts` (tested, incl. against the real Python service): catalogues (species, limit units, effluent parameters, stream types, destinations), `statusOf` (compliant/warning/exceeded/none, warn at 0.9 by default), `emissionView`/`effluentView` (API response -> typed view), `guessEffluentColumn`, `checkEffluentColumns`.
- Emissions tab: dataset from the Baseline tab, reference O2, fuel, hours, fuel constants, limits editor (no limits built in - the user enters the permit values), GWP editor, result table with status, CO2 / CO2-eq intensity, notes, findings and actions.
- Effluent tab: streams and limits editors, its own import (file or paste; columns `<stream>.<param>`, header-to-column mapping with guesses), stored as datasets with `purpose: 'effluent'`, per-stream tables and site summary.
- Not done: effluent range filter/manual entry/live data, charts, cooling-tower salt balance and PV avoided CO2 (not in the API), status colours need CSS classes `status-compliant|warning|exceeded|none` in the host app. Angular templates remain uncompiled.

# Angular layer (not compiled yet)

Standalone-component code meant to be copied to `src/app/power-plant/` of the MEASUR repo together with `../core/` (as `src/app/power-plant/core/`; fix the `../core/...` import paths if you place them elsewhere).
It was written against MEASUR's conventions (`docs/architecture/main-tab-routing.md`) but has **never been compiled**: the authoring environment had no `node_modules`. Expect type errors on the first `npx tsc -p src/tsconfig.app.json --noEmit` and fix them there. The framework-free `../core/` is compiled and tested.

Mount: in MEASUR's routing add `{ path: 'power-plant', loadChildren: () => import('./power-plant/angular/power-plant.routes').then(m => m.POWER_PLANT_ROUTES) }`.
Real tabs: *baseline* (data entry: Excel/CSV, manual grid, live-connection settings) *analysis*, *emissions* and *effluent*; the others use `PlaceholderTabComponent`. `xlsx` (already a MEASUR dependency) is imported lazily in the baseline tab. Live OPC UA/MQTT needs a `LiveBridge` provided under `POWER_PLANT_LIVE_BRIDGE` (desktop build); without it the tab only stores the settings. No change to MEASUR's `Assessment`/`AssessmentType` models or its IndexedDB (own database `power-plant`).

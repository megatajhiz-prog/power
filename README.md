# Power-plant energy and water efficiency platform (prototype core)

Implements the SRS: data catalogue, database, validation, and the first modules.

| Part | Status |
|---|---|
| `db/schema.sql`, `db/schema_env.sql` | PostgreSQL 16 schema (29 tables): units, measurements, references, results, solutions, emissions, effluent. Tested by loading and constraint checks. TimescaleDB lines are commented out and untested. |
| `powerplant/variables.py` | 193 input variables for 8 unit types + 22 effluent parameters (single source of truth) |
| `powerplant/templates.py` | generates `templates/*.csv` and `db/seed_*.sql` from the catalogue |
| `powerplant/core/` | units, ideal-gas thermodynamics, validation, gap filling, steady-state detection |
| `powerplant/modules/gas_turbine.py` | indices, ISO correction, gap split (ambient / controllable / degradation), diagnosis, inlet cooling, uncertainty |
| `powerplant/modules/emissions.py` | NOx/CO/SO2/NH3 (CEMS), CO2 (carbon balance), CH4, O2 correction, compliance, CO2eq, PV avoided CO2 |
| `powerplant/modules/effluent.py` | per-stream loads, compliance, thermal load, reuse potential, site summary, cooling-tower salt balance and COC effect |
| `powerplant/core/steam.py` | IAPWS-IF97 regions 1, 2 and saturation, verified against the standard's check values (region 3 raises an error) |
| `powerplant/core/uncertainty.py` | Taylor propagation of sensor uncertainty through any performance function |
| `powerplant/modules/steam_plant.py` | boiler direct/indirect efficiency, HP efficiency, heat rate, condenser expected back-pressure, heat-rate deviation table, diagnosis, uncertainty |
| `powerplant/modules/hrsg.py` | HRSG / waste-heat recovery: gas-steam heat balance check, recovery ratio, pinch, economizer approach, acid dew-point margin, extra recovery potential, diagnosis |
| `powerplant/modules/combined_cycle.py` | plant efficiency and heat rate, bottoming-cycle efficiency, stack loss, heat-rate deviation table (ambient / stack temperature / bottoming cycle / GT side), diagnosis |
| `powerplant/modules/diesel.py` | Diesel/gas engine: SFC and efficiency, ambient-corrected SFC vs part-load reference, fuel/cost/CO2 gap, jacket + exhaust heat-recovery potential, exhaust spread, charge-air and lube-oil checks |
| `powerplant/modules/expanders.py` | Gas/air expander (GE) and steam expander (SE): isentropic efficiency, shaft-power balance check, power gap vs user reference efficiency, hydrate margin (GE), wet exhaust, PRV bypass and make-up (SE), uncertainty |
| `powerplant/modules/photovoltaic.py` | PV: PR and temperature-corrected PR, expected power, loss split (soiling / availability / unexplained), clipping, inverter efficiency, module-temperature check, cleaning water, avoided CO2, annual value, uncertainty |
| `powerplant/modules/water_balance.py` | Site water balance: grouped streams, closure error vs meter uncertainty, specific intake/consumption/discharge, recycle ratio, cooling-tower COC from flows and TDS, evaporation check, COC-target and benchmark savings, reuse value, row for the `water_balance` table |

## Setup
    python -m powerplant.templates templates db          # regenerate templates and seeds (generated files are not committed)
    psql -f db/schema.sql -f db/seed_variables.sql -f db/schema_env.sql -f db/seed_effluent_parameters.sql
    python -m pytest tests -q                            # 159 tests
    python examples/demo_pipeline.py                     # synthetic end-to-end run

## Limitations (read before using numbers)
* Gas thermodynamics is a built-in ideal-gas model (error < ~0.5 % in cp for air and lean exhaust). Steam/water uses
  IAPWS-IF97 (regions 1, 2, saturation); the near-critical region 3 and region 5 are not implemented.
* Steam module: indirect boiler method and F-factor flow are natural gas only; feed-water-heater TTD/DCA, reheat spray and
  main-steam temperature deviation are not modelled yet; LP efficiency and reheat/LP flow fractions are stated assumptions.
* GT correction curves and the part-load heat-rate curve are GENERIC placeholders. Results are labelled
  `correction_source = generic`; load OEM curves with `CorrectionCurves.from_oem` before relying on them.
* No emission limit, discharge limit or GWP value is built in. Load the permit/standard of the site.
* Stack flow without a flow meter uses an approximate F-factor (natural gas only) with 10 % assumed uncertainty.
* Load fraction is relative to ambient-corrected capability; base load with real degradation reads slightly below 100 %.
* Uncertainty treats sensor sigma as fully systematic (conservative); default sigmas in the catalogue are typical, not certified.
* CC module: exhaust heat comes from a gas-turbine energy balance (no exhaust flow in the catalogue) with an assumed 2 % GT loss; ambient and part-load curves are generic placeholders; condenser back-pressure is flagged but not costed.
* Diesel module: derating, SFC ambient coefficient and part-load SFC curve are generic; engine-health checks (charge air, lube oil) only run against user-supplied references.
* Expander module: no reference efficiency is built in (`eta_is_ref` is required); hydrate margin, minimum outlet quality (0.88) and shaft/enthalpy range are generic thresholds; SE outlet enthalpy comes from shaft power when the outlet is wet.
* PV module: reference PR (`pr_ref_tc`, default 0.88), temperature coefficient (-0.35 %/degC), NOCT (45 degC) and all alarm thresholds are generic; supply commissioning values. Annual value needs `annual_poa_kwh_m2`.
* Water balance: meter uncertainty defaults to 2 % per flow; benchmark and COC target are user data; a higher COC is not checked against scaling/corrosion limits; the evaporation check uses a generic 80 % latent share of the rejected heat.
* HRSG module: single pressure level; power estimate only if the user supplies `steam_cycle_eta`.
* Data entry (`powerplant/ingest.py`): manual, Excel/CSV and live sources. Offline modes take a year range with an optional month/day/hour window per year; live mode keeps a rolling buffer and has no range. Dates are Gregorian only (Jalali dates are reported as unparsable). No OPC UA or MQTT adapter exists yet; `OnlineSource` is the plug-in point.
* Pipeline (`powerplant/pipeline.py`): `run` validates, fills short gaps, applies steady-state (only when the sampling step is 15 min or finer) and calls a module's `analyze`; `run_periods` repeats it per day/month/year for trend tables. Catalogue-required columns that are absent are only a warning; the module decides whether it can run.
* API (`powerplant/api.py`): `python -m powerplant.api request.json` or `--serve 8080` (stdlib HTTP, POST /analyze) runs ingest -> pipeline -> analysis from a JSON request. All unit types are registered (see "API: supported units"). The server has no authentication and binds to 127.0.0.1.

## API: supported units
`unit_type` may be GT, ST, CC, HR, DG, GE, SE or PV. `python -m powerplant.api --schema` (or `GET /schema` with `--serve`) lists, per unit, the reference fields (required/optional, defaults, help), required columns, variables and extra arguments. Limitations: reference `curves` and `gas` are not settable through JSON (module defaults apply); PV steady-state filter is off by default.

## Web UI
`python -m powerplant.api --serve 8080` serves the data-entry UI at `http://127.0.0.1:8080/` (same origin as `POST /analyze`), so the "run analysis" button works directly. Local only, no authentication.

## Online adapters (OPC UA, MQTT)
`powerplant/online.py` provides `OpcUaSource(endpoint, {column: nodeid})` (polling) and `MqttSource(host, {topic: column})` (push, bounded buffer, `+`/`#` wildcards, bare-number or JSON payloads incl. batches and multi-tag objects). Both are `OnlineSource`s, so `LiveBuffer(src).poll()` works unchanged. The protocol libraries are optional and imported lazily (`pip install asyncua paho-mqtt`). Tested with injected fake clients only; **not yet tested against a real OPC UA server or MQTT broker**. Credentials/TLS for OPC UA (certificates, security policy) are not configured yet.

## Emissions and effluent through the API and UI
`powerplant/api_env.py` adds two request kinds (`"analysis_kind": "emissions"` for GT/ST/CC/HR/DG stack data, `"effluent"` for one or more streams with columns named `<stream>.<parameter>`). Limits (permit values), GWP and receiving-water data are always supplied by the user; nothing regulatory is built in. The web UI has a matching "analysis type" selector with a limits editor, stream editor and result view. Not covered through the API yet: cooling-tower salt balance, PV avoided CO2, `below_dl` (detection-limit) flags.

## PFD prototype (phase 4)
`python -m powerplant.api --serve 8080` also serves **PFD Studio** at `/studio` (professional editor: 248-symbol equipment and ISA 5.1 instrument bank, orthogonal piping, zoom/pan/minimap, technical data per item, time-series binding with playback and alarms, mass-balance validation, templates, SVG/PNG/JSON export; rebuild with `python powerplant/web/studio/build.py`), and serves the interactive PFD at `/pfd`: editable per-plant diagrams (undo/redo, versions, validation), historical playback (simulated day, live recording or pasted CSV with tag columns), before/after comparison, and a water-balance Sankey. All values in it are simulated or user-typed demo data; it is not yet connected to the analysis API, and the PFD/versions are stored only in the browser (`localStorage`), not in the `pfd_*` database tables.
The PFD can also load a real API response (single result or a daily/monthly/yearly trend) into its playback: only indices that map to diagram tags are shown (output power and heat rate for now); other tags stay at demo nominal values.

## MEASUR integration
Design for embedding this system in MEASUR (navigation only, own storage, hybrid engine): `docs/measur-integration.md`.

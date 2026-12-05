-- =====================================================================
-- Power Plant Energy & Water Efficiency Platform - database schema
-- Target: PostgreSQL 14+ ; TimescaleDB is optional (see section 9)
-- All physical values are stored in SI-based canonical units; the
-- original unit and value of manual entries is kept in raw_unit/raw_value.
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS ppee;
SET search_path = ppee, public;

-- ---------------------------------------------------------------------
-- 1. Enumerations
-- ---------------------------------------------------------------------
CREATE TYPE unit_type AS ENUM (
    'GT',   -- gas turbine
    'ST',   -- steam power plant
    'CC',   -- combined cycle
    'DG',   -- diesel generator
    'HR',   -- HRSG / waste-heat-to-power
    'GE',   -- gas/air expansion turbine
    'SE',   -- steam expansion turbine
    'PV'    -- photovoltaic
);

CREATE TYPE data_source AS ENUM ('manual', 'file', 'online', 'calculated');
CREATE TYPE quality_flag AS ENUM ('good', 'suspect', 'bad', 'substituted');
CREATE TYPE user_role AS ENUM ('viewer', 'operator', 'energy_engineer', 'admin');
CREATE TYPE ref_kind AS ENUM ('design', 'baseline', 'best_historical', 'corrected');
CREATE TYPE gap_class AS ENUM ('operational', 'maintenance', 'inherent', 'environmental');
CREATE TYPE rec_status AS ENUM ('proposed', 'accepted', 'rejected', 'implemented', 'verified');

-- ---------------------------------------------------------------------
-- 2. Organisation: sites and units
-- ---------------------------------------------------------------------
CREATE TABLE site (
    site_id         SERIAL PRIMARY KEY,
    name            TEXT NOT NULL UNIQUE,
    latitude        DOUBLE PRECISION CHECK (latitude  BETWEEN -90  AND 90),
    longitude       DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180),
    elevation_m     DOUBLE PRECISION NOT NULL DEFAULT 0,
    timezone        TEXT NOT NULL DEFAULT 'Asia/Tehran',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE unit (
    unit_id         SERIAL PRIMARY KEY,
    site_id         INTEGER NOT NULL REFERENCES site(site_id) ON DELETE CASCADE,
    code            TEXT NOT NULL,
    name            TEXT NOT NULL,
    type            unit_type NOT NULL,
    parent_unit_id  INTEGER REFERENCES unit(unit_id),   -- e.g. GT and ST inside a CC
    rated_power_kw  DOUBLE PRECISION CHECK (rated_power_kw > 0),
    commissioned_on DATE,
    fuel_type       TEXT,                                -- natural_gas, diesel, mazut, none ...
    config          JSONB NOT NULL DEFAULT '{}'::jsonb,  -- unit-specific design data
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (site_id, code)
);
CREATE INDEX unit_type_idx ON unit(type);

-- ---------------------------------------------------------------------
-- 3. Variable catalogue (single source of truth for inputs)
--    Loaded from powerplant/variables.py by the seeding script.
-- ---------------------------------------------------------------------
CREATE TABLE variable (
    variable_id     SERIAL PRIMARY KEY,
    unit_type       unit_type NOT NULL,
    name            TEXT NOT NULL,              -- e.g. 'p_el_kw'
    description     TEXT NOT NULL,
    canonical_unit  TEXT NOT NULL,              -- e.g. 'kW', 'degC', 'kPa'
    min_value       DOUBLE PRECISION,
    max_value       DOUBLE PRECISION,
    required        BOOLEAN NOT NULL DEFAULT FALSE,
    sensor_sigma    DOUBLE PRECISION,           -- default 1-sigma uncertainty (canonical unit)
    category        TEXT NOT NULL DEFAULT 'process',  -- process | ambient | water | fuel | static
    UNIQUE (unit_type, name),
    CHECK (min_value IS NULL OR max_value IS NULL OR min_value < max_value)
);

-- Mapping between online tags and variables (editable by admin)
CREATE TABLE tag_mapping (
    mapping_id      SERIAL PRIMARY KEY,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id) ON DELETE CASCADE,
    variable_id     INTEGER NOT NULL REFERENCES variable(variable_id),
    source_system   TEXT NOT NULL,              -- 'opcua', 'modbus', 'pi', 'rest'
    tag             TEXT NOT NULL,              -- tag address in the source system
    scale           DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    offset_val      DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    source_unit     TEXT NOT NULL,              -- unit used by the source system
    poll_seconds    INTEGER NOT NULL DEFAULT 60 CHECK (poll_seconds >= 1),
    enabled         BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (unit_id, variable_id, source_system, tag)
);

-- ---------------------------------------------------------------------
-- 4. Time-series measurements (raw + validated)
-- ---------------------------------------------------------------------
CREATE TABLE measurement (
    ts              TIMESTAMPTZ NOT NULL,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id) ON DELETE CASCADE,
    variable_id     INTEGER NOT NULL REFERENCES variable(variable_id),
    value           DOUBLE PRECISION NOT NULL,   -- canonical unit
    quality         quality_flag NOT NULL DEFAULT 'good',
    source          data_source NOT NULL,
    raw_value       DOUBLE PRECISION,            -- as entered / received
    raw_unit        TEXT,
    ingest_batch_id BIGINT,
    PRIMARY KEY (unit_id, variable_id, ts)
);
CREATE INDEX measurement_ts_idx ON measurement (ts DESC);
CREATE INDEX measurement_quality_idx ON measurement (unit_id, quality) WHERE quality <> 'good';

CREATE TABLE ingest_batch (
    batch_id        BIGSERIAL PRIMARY KEY,
    source          data_source NOT NULL,
    filename        TEXT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    rows_total      INTEGER,
    rows_rejected   INTEGER,
    errors          JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by      INTEGER                      -- FK added after app_user
);

-- Operating-state segments detected by the steady-state detector
CREATE TABLE operating_window (
    window_id       BIGSERIAL PRIMARY KEY,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id) ON DELETE CASCADE,
    t_start         TIMESTAMPTZ NOT NULL,
    t_end           TIMESTAMPTZ NOT NULL,
    state           TEXT NOT NULL CHECK (state IN ('steady','transient','startup','shutdown','offline')),
    mean_load_frac  DOUBLE PRECISION,
    CHECK (t_end > t_start)
);
CREATE INDEX operating_window_idx ON operating_window (unit_id, t_start, t_end);

-- ---------------------------------------------------------------------
-- 5. References (design / baseline curves) with versioning
-- ---------------------------------------------------------------------
CREATE TABLE reference_set (
    ref_id          SERIAL PRIMARY KEY,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id) ON DELETE CASCADE,
    kind            ref_kind NOT NULL,
    version         INTEGER NOT NULL DEFAULT 1,
    valid_from      DATE NOT NULL,
    valid_to        DATE,
    description     TEXT,
    source_doc      TEXT,                         -- OEM document / test report
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (unit_id, kind, version)
);

-- A reference value is either a scalar (design point) or a point on a curve
CREATE TABLE reference_value (
    ref_value_id    BIGSERIAL PRIMARY KEY,
    ref_id          INTEGER NOT NULL REFERENCES reference_set(ref_id) ON DELETE CASCADE,
    metric          TEXT NOT NULL,                -- e.g. 'heat_rate_kj_kwh', 'power_correction'
    x_name          TEXT,                         -- e.g. 't_amb_c' ; NULL for a scalar
    x_value         DOUBLE PRECISION,
    y_value         DOUBLE PRECISION NOT NULL,
    CHECK ((x_name IS NULL) = (x_value IS NULL))
);
CREATE INDEX reference_value_idx ON reference_value (ref_id, metric, x_name, x_value);

-- ---------------------------------------------------------------------
-- 6. Calculation results
-- ---------------------------------------------------------------------
CREATE TABLE calc_run (
    run_id          BIGSERIAL PRIMARY KEY,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id) ON DELETE CASCADE,
    t_start         TIMESTAMPTZ NOT NULL,
    t_end           TIMESTAMPTZ NOT NULL,
    module_version  TEXT NOT NULL,                -- code version for traceability (NFR-05)
    ref_id          INTEGER REFERENCES reference_set(ref_id),
    run_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    steady_only     BOOLEAN NOT NULL DEFAULT TRUE,
    parameters      JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE kpi_result (
    kpi_id          BIGSERIAL PRIMARY KEY,
    run_id          BIGINT NOT NULL REFERENCES calc_run(run_id) ON DELETE CASCADE,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id),
    ts              TIMESTAMPTZ NOT NULL,         -- window midpoint
    kpi             TEXT NOT NULL,                -- e.g. 'heat_rate_corr_kj_kwh'
    value           DOUBLE PRECISION NOT NULL,
    uncertainty     DOUBLE PRECISION,             -- 95 % half-width, same unit
    unit_label      TEXT NOT NULL,
    reference_value DOUBLE PRECISION,
    confidence      TEXT NOT NULL DEFAULT 'normal' CHECK (confidence IN ('normal','low')),
    UNIQUE (run_id, kpi, ts)
);
CREATE INDEX kpi_result_idx ON kpi_result (unit_id, kpi, ts DESC);

CREATE TABLE gap_result (
    gap_id          BIGSERIAL PRIMARY KEY,
    run_id          BIGINT NOT NULL REFERENCES calc_run(run_id) ON DELETE CASCADE,
    kpi             TEXT NOT NULL,
    ref_kind        ref_kind NOT NULL,
    gap_value       DOUBLE PRECISION NOT NULL,
    gap_class       gap_class NOT NULL,
    energy_mwh_yr   DOUBLE PRECISION,
    fuel_gj_yr      DOUBLE PRECISION,
    water_m3_yr     DOUBLE PRECISION,
    cost_per_yr     DOUBLE PRECISION,
    co2_t_yr        DOUBLE PRECISION,
    significant     BOOLEAN NOT NULL DEFAULT TRUE    -- gap > uncertainty
);

CREATE TABLE water_balance (
    wb_id           BIGSERIAL PRIMARY KEY,
    site_id         INTEGER NOT NULL REFERENCES site(site_id) ON DELETE CASCADE,
    period_start    TIMESTAMPTZ NOT NULL,
    period_end      TIMESTAMPTZ NOT NULL,
    w_intake_m3     DOUBLE PRECISION,
    w_evap_m3       DOUBLE PRECISION,
    w_drift_m3      DOUBLE PRECISION,
    w_blowdown_m3   DOUBLE PRECISION,
    w_process_m3    DOUBLE PRECISION,
    w_leak_m3       DOUBLE PRECISION,
    w_storage_delta_m3 DOUBLE PRECISION,
    closure_error_pct  DOUBLE PRECISION,
    coc             DOUBLE PRECISION CHECK (coc IS NULL OR coc >= 1),
    specific_water_m3_mwh DOUBLE PRECISION
);

-- ---------------------------------------------------------------------
-- 7. Solutions library and evaluations
-- ---------------------------------------------------------------------
CREATE TABLE solution (
    solution_id     SERIAL PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    title           TEXT NOT NULL,
    unit_types      unit_type[] NOT NULL,
    trigger_rule    JSONB NOT NULL,               -- {"kpi": "...", "op": ">", "threshold": ..., "cause": "..."}
    effect_model    JSONB NOT NULL DEFAULT '{}'::jsonb,
    capex_min       DOUBLE PRECISION,
    capex_max       DOUBLE PRECISION,
    duration_days   INTEGER,
    risk_score      SMALLINT CHECK (risk_score BETWEEN 1 AND 5),
    prerequisites   TEXT,
    active          BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE recommendation (
    rec_id          BIGSERIAL PRIMARY KEY,
    run_id          BIGINT NOT NULL REFERENCES calc_run(run_id) ON DELETE CASCADE,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id),
    solution_id     INTEGER NOT NULL REFERENCES solution(solution_id),
    cause           TEXT NOT NULL,
    energy_saving_mwh_yr DOUBLE PRECISION,
    fuel_saving_gj_yr    DOUBLE PRECISION,
    water_saving_m3_yr   DOUBLE PRECISION,
    co2_saving_t_yr      DOUBLE PRECISION,
    capex           DOUBLE PRECISION,
    opex_yr         DOUBLE PRECISION,
    npv             DOUBLE PRECISION,
    pbp_years       DOUBLE PRECISION,
    irr             DOUBLE PRECISION,
    score           DOUBLE PRECISION,
    rank            INTEGER,
    status          rec_status NOT NULL DEFAULT 'proposed',
    reviewed_by     INTEGER,                      -- FK added after app_user
    reviewed_at     TIMESTAMPTZ,
    notes           TEXT
);
CREATE INDEX recommendation_idx ON recommendation (unit_id, status, rank);

-- ---------------------------------------------------------------------
-- 8. Settings, users, audit
-- ---------------------------------------------------------------------
CREATE TABLE price_setting (
    price_id        SERIAL PRIMARY KEY,
    site_id         INTEGER NOT NULL REFERENCES site(site_id) ON DELETE CASCADE,
    valid_from      DATE NOT NULL,
    fuel_price_per_gj     DOUBLE PRECISION NOT NULL CHECK (fuel_price_per_gj >= 0),
    electricity_price_per_kwh DOUBLE PRECISION NOT NULL CHECK (electricity_price_per_kwh >= 0),
    water_price_per_m3    DOUBLE PRECISION NOT NULL CHECK (water_price_per_m3 >= 0),
    co2_factor_kg_per_gj  DOUBLE PRECISION NOT NULL CHECK (co2_factor_kg_per_gj >= 0),
    discount_rate   DOUBLE PRECISION NOT NULL DEFAULT 0.15 CHECK (discount_rate >= 0),
    horizon_years   SMALLINT NOT NULL DEFAULT 10 CHECK (horizon_years > 0),
    UNIQUE (site_id, valid_from)
);

CREATE TABLE app_user (
    user_id         SERIAL PRIMARY KEY,
    username        TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    role            user_role NOT NULL DEFAULT 'viewer',
    language        TEXT NOT NULL DEFAULT 'fa' CHECK (language IN ('fa','en')),
    calendar        TEXT NOT NULL DEFAULT 'jalali' CHECK (calendar IN ('jalali','gregorian')),
    active          BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE ingest_batch   ADD FOREIGN KEY (created_by)  REFERENCES app_user(user_id);
ALTER TABLE recommendation ADD FOREIGN KEY (reviewed_by) REFERENCES app_user(user_id);

CREATE TABLE audit_log (
    audit_id        BIGSERIAL PRIMARY KEY,
    ts              TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id         INTEGER REFERENCES app_user(user_id),
    action          TEXT NOT NULL,                -- 'update_reference', 'edit_mapping', ...
    object_table    TEXT NOT NULL,
    object_id       TEXT,
    old_value       JSONB,
    new_value       JSONB
);

-- ---------------------------------------------------------------------
-- 9. TimescaleDB (optional; run only if the extension is installed)
-- ---------------------------------------------------------------------
-- CREATE EXTENSION IF NOT EXISTS timescaledb;
-- SELECT create_hypertable('ppee.measurement', 'ts', chunk_time_interval => INTERVAL '7 days');
-- ALTER TABLE ppee.measurement SET (timescaledb.compress,
--       timescaledb.compress_segmentby = 'unit_id, variable_id');
-- SELECT add_compression_policy('ppee.measurement', INTERVAL '30 days');
--
-- Continuous aggregate: hourly means of good/substituted values
-- CREATE MATERIALIZED VIEW ppee.measurement_hourly
-- WITH (timescaledb.continuous) AS
-- SELECT time_bucket('1 hour', ts) AS bucket, unit_id, variable_id,
--        avg(value) AS mean, stddev(value) AS sd, count(*) AS n
-- FROM ppee.measurement
-- WHERE quality IN ('good','substituted')
-- GROUP BY bucket, unit_id, variable_id;

-- Without TimescaleDB, plain PostgreSQL works; for large volumes partition
-- ppee.measurement by RANGE (ts) monthly instead.

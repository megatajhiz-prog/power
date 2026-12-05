-- =====================================================================
-- Migration 002: atmospheric emissions and wastewater (effluent)
-- Run after schema.sql. Emission and effluent LIMITS are user data:
-- no regulatory limit value is seeded; each site loads its own standard.
-- =====================================================================
SET search_path = ppee, public;

CREATE TYPE effluent_stream_type AS ENUM (
    'cooling_tower_blowdown', 'boiler_blowdown', 'demin_regeneration', 'ro_reject',
    'compressor_wash', 'chemical_cleaning', 'oily_water', 'closed_cooling_leak',
    'pv_wash', 'sanitary', 'stormwater', 'other');
CREATE TYPE effluent_destination AS ENUM (
    'surface_water', 'sewer', 'soil_absorption', 'irrigation', 'reuse', 'evaporation_pond', 'other');
CREATE TYPE sample_type AS ENUM ('grab', 'composite', 'online');
CREATE TYPE emission_method AS ENUM ('cems', 'fuel_based', 'emission_factor');
CREATE TYPE limit_kind AS ENUM ('max', 'min', 'range', 'delta_t');

-- ---------------------------------------------------------------------
-- A. Atmospheric emissions
-- ---------------------------------------------------------------------
CREATE TABLE emission_species (
    species         TEXT PRIMARY KEY,                -- NOx, CO, SO2, PM, CO2, CH4, N2O, NH3
    name            TEXT NOT NULL,
    molar_mass      DOUBLE PRECISION,                -- g/mol (for ppm -> mg/Nm3)
    is_ghg          BOOLEAN NOT NULL DEFAULT FALSE,
    gwp100          DOUBLE PRECISION,                -- user-selected IPCC assessment report value
    gwp_source      TEXT
);

-- Emission factors for units without CEMS (AP-42, OEM, national inventory ...)
CREATE TABLE emission_factor (
    factor_id       SERIAL PRIMARY KEY,
    unit_type       unit_type NOT NULL,
    fuel_type       TEXT NOT NULL,
    species         TEXT NOT NULL REFERENCES emission_species(species),
    value           DOUBLE PRECISION NOT NULL CHECK (value >= 0),
    value_unit      TEXT NOT NULL,                   -- e.g. 'kg/GJ', 'g/kWh'
    source          TEXT NOT NULL,
    UNIQUE (unit_type, fuel_type, species, source)
);

CREATE TABLE emission_limit (
    limit_id        SERIAL PRIMARY KEY,
    site_id         INTEGER REFERENCES site(site_id) ON DELETE CASCADE,
    unit_type       unit_type NOT NULL,
    fuel_type       TEXT,
    species         TEXT NOT NULL REFERENCES emission_species(species),
    limit_value     DOUBLE PRECISION NOT NULL CHECK (limit_value >= 0),
    limit_unit      TEXT NOT NULL CHECK (limit_unit IN ('mg/Nm3', 'g/kWh', 't/yr')),
    ref_o2_pct      DOUBLE PRECISION CHECK (ref_o2_pct IS NULL OR (ref_o2_pct >= 0 AND ref_o2_pct < 20.9)),
    averaging       TEXT NOT NULL CHECK (averaging IN ('hourly', 'daily', 'monthly', 'annual')),
    standard_name   TEXT NOT NULL,                   -- the regulation / permit it comes from
    valid_from      DATE NOT NULL,
    valid_to        DATE
);
CREATE INDEX emission_limit_idx ON emission_limit (unit_type, species);

CREATE TABLE emission_result (
    result_id       BIGSERIAL PRIMARY KEY,
    run_id          BIGINT NOT NULL REFERENCES calc_run(run_id) ON DELETE CASCADE,
    unit_id         INTEGER NOT NULL REFERENCES unit(unit_id),
    ts              TIMESTAMPTZ NOT NULL,
    species         TEXT NOT NULL REFERENCES emission_species(species),
    method          emission_method NOT NULL,
    conc_meas_ppm   DOUBLE PRECISION,
    conc_ref_mg_nm3 DOUBLE PRECISION,                -- corrected to reference O2
    mass_kg_h       DOUBLE PRECISION,
    specific_g_kwh  DOUBLE PRECISION,
    limit_id        INTEGER REFERENCES emission_limit(limit_id),
    compliance_ratio DOUBLE PRECISION,               -- value / limit ; > 1 = exceedance
    uncertainty_rel DOUBLE PRECISION,
    UNIQUE (run_id, unit_id, ts, species)
);
CREATE INDEX emission_result_idx ON emission_result (unit_id, species, ts DESC);

INSERT INTO emission_species (species, name, molar_mass, is_ghg) VALUES
    ('NOx', 'Nitrogen oxides (as NO2)', 46.006, FALSE),
    ('CO',  'Carbon monoxide', 28.010, FALSE),
    ('SO2', 'Sulfur dioxide', 64.066, FALSE),
    ('PM',  'Particulate matter', NULL, FALSE),
    ('NH3', 'Ammonia (SCR slip)', 17.031, FALSE),
    ('CO2', 'Carbon dioxide', 44.010, TRUE),
    ('CH4', 'Methane', 16.043, TRUE),
    ('N2O', 'Nitrous oxide', 44.013, TRUE)
ON CONFLICT DO NOTHING;
-- gwp100 / gwp_source are intentionally NULL: the site selects its reporting basis (IPCC AR5, AR6 ...).

-- ---------------------------------------------------------------------
-- B. Wastewater / effluent
-- ---------------------------------------------------------------------
CREATE TABLE effluent_parameter (
    param_id        SERIAL PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    unit            TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('conc', 'ph', 'temp', 'flow', 'cond')),
    min_value       DOUBLE PRECISION,
    max_value       DOUBLE PRECISION
);

CREATE TABLE effluent_stream (
    stream_id       SERIAL PRIMARY KEY,
    site_id         INTEGER NOT NULL REFERENCES site(site_id) ON DELETE CASCADE,
    unit_id         INTEGER REFERENCES unit(unit_id) ON DELETE SET NULL,   -- NULL = site-level stream
    code            TEXT NOT NULL,
    name            TEXT NOT NULL,
    stream_type     effluent_stream_type NOT NULL,
    destination     effluent_destination NOT NULL,
    receiving_body  TEXT,
    receiving_temp_c DOUBLE PRECISION,               -- for thermal-load limits
    recoverable_frac DOUBLE PRECISION CHECK (recoverable_frac IS NULL OR recoverable_frac BETWEEN 0 AND 1),
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (site_id, code)
);

CREATE TABLE effluent_sample (
    sample_id       BIGSERIAL PRIMARY KEY,
    stream_id       INTEGER NOT NULL REFERENCES effluent_stream(stream_id) ON DELETE CASCADE,
    ts              TIMESTAMPTZ NOT NULL,
    type            sample_type NOT NULL,
    flow_m3_h       DOUBLE PRECISION CHECK (flow_m3_h >= 0),
    lab_ref         TEXT,
    source          data_source NOT NULL DEFAULT 'manual',
    UNIQUE (stream_id, ts, type)
);
CREATE INDEX effluent_sample_idx ON effluent_sample (stream_id, ts DESC);

CREATE TABLE effluent_value (
    sample_id       BIGINT NOT NULL REFERENCES effluent_sample(sample_id) ON DELETE CASCADE,
    param_id        INTEGER NOT NULL REFERENCES effluent_parameter(param_id),
    value           DOUBLE PRECISION NOT NULL CHECK (value >= 0 OR value IS NULL),
    below_detection BOOLEAN NOT NULL DEFAULT FALSE,   -- value holds the detection limit
    quality         quality_flag NOT NULL DEFAULT 'good',
    PRIMARY KEY (sample_id, param_id)
);

-- Discrete events (chemical cleaning, regeneration, wash) with total volume
CREATE TABLE effluent_event (
    event_id        BIGSERIAL PRIMARY KEY,
    stream_id       INTEGER NOT NULL REFERENCES effluent_stream(stream_id) ON DELETE CASCADE,
    t_start         TIMESTAMPTZ NOT NULL,
    t_end           TIMESTAMPTZ,
    volume_m3       DOUBLE PRECISION NOT NULL CHECK (volume_m3 >= 0),
    chemical        TEXT,
    chemical_kg     DOUBLE PRECISION CHECK (chemical_kg >= 0),
    notes           TEXT
);

CREATE TABLE effluent_limit (
    limit_id        SERIAL PRIMARY KEY,
    site_id         INTEGER REFERENCES site(site_id) ON DELETE CASCADE,
    destination     effluent_destination NOT NULL,
    param_id        INTEGER NOT NULL REFERENCES effluent_parameter(param_id),
    kind            limit_kind NOT NULL DEFAULT 'max',
    limit_max       DOUBLE PRECISION,
    limit_min       DOUBLE PRECISION,
    averaging       TEXT NOT NULL DEFAULT 'instant' CHECK (averaging IN ('instant', 'daily', 'monthly', 'annual')),
    standard_name   TEXT NOT NULL,
    valid_from      DATE NOT NULL,
    valid_to        DATE,
    CHECK ((kind = 'max'  AND limit_max IS NOT NULL) OR
           (kind = 'min'  AND limit_min IS NOT NULL) OR
           (kind = 'range' AND limit_min IS NOT NULL AND limit_max IS NOT NULL AND limit_min < limit_max) OR
           (kind = 'delta_t' AND limit_max IS NOT NULL))
);
CREATE INDEX effluent_limit_idx ON effluent_limit (destination, param_id);

CREATE TABLE effluent_result (
    result_id       BIGSERIAL PRIMARY KEY,
    run_id          BIGINT REFERENCES calc_run(run_id) ON DELETE CASCADE,
    stream_id       INTEGER NOT NULL REFERENCES effluent_stream(stream_id) ON DELETE CASCADE,
    period_start    TIMESTAMPTZ NOT NULL,
    period_end      TIMESTAMPTZ NOT NULL,
    volume_m3       DOUBLE PRECISION,
    param_id        INTEGER REFERENCES effluent_parameter(param_id),
    mean_value      DOUBLE PRECISION,
    max_value       DOUBLE PRECISION,
    load_kg         DOUBLE PRECISION,
    limit_id        INTEGER REFERENCES effluent_limit(limit_id),
    compliance_ratio DOUBLE PRECISION,
    exceeded        BOOLEAN,
    thermal_load_kw DOUBLE PRECISION,
    specific_m3_mwh DOUBLE PRECISION,
    reuse_potential_m3 DOUBLE PRECISION
);
CREATE INDEX effluent_result_idx ON effluent_result (stream_id, period_start DESC);

-- ---------------------------------------------------------------------
-- C. Link environmental impact to the solution library
-- ---------------------------------------------------------------------
ALTER TABLE solution ADD COLUMN category TEXT NOT NULL DEFAULT 'energy'
    CHECK (category IN ('energy', 'water', 'emission', 'effluent'));
ALTER TABLE recommendation
    ADD COLUMN emission_change_t_yr JSONB NOT NULL DEFAULT '{}'::jsonb,   -- {"NOx": -12.5, "CO2": -800}
    ADD COLUMN effluent_change_m3_yr DOUBLE PRECISION,
    ADD COLUMN tradeoff_note TEXT;                                          -- e.g. 'adds water use'

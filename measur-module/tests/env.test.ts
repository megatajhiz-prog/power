import test from 'node:test';
import assert from 'node:assert/strict';
import { statusOf, emissionView, effluentView, guessEffluentColumn, checkEffluentColumns, EFFLUENT_PARAMS } from '../core/env';
import { AnalysisResponse } from '../core/types';

test('statusOf: boundaries and missing limit', () => {
  assert.equal(statusOf(1.0001), 'exceeded'); assert.equal(statusOf(1), 'warning'); assert.equal(statusOf(0.9), 'warning');
  assert.equal(statusOf(0.89), 'compliant'); assert.equal(statusOf(0.5, 0.5), 'warning');
  assert.equal(statusOf(null), 'none'); assert.equal(statusOf(NaN), 'none');
});

test('emissionView maps a real API response shape', () => {
  const r = { ok: true, table: [
    { species: 'NOx', method: 'cems', conc_ref_mg_nm3: 70.2, ref_o2_pct: 15, mass_kg_h: 65.6, specific_g_kwh: 0.66, annual_t: 525, uncertainty_rel: 0.05, limit: 50, limit_unit: 'mg/Nm3', compliance_ratio: 1.40, standard: 'site' },
    { species: 'CO2', method: 'fuel_based', mass_kg_h: 55401, specific_g_kwh: 554, annual_t: 443209, limit: null, compliance_ratio: null }],
    co2_intensity_kg_mwh: 554, co2eq_intensity_kg_mwh: null, notes: ['n'], diagnoses: [{ code: 'EM-N01', cause: 'c', evidence: 'e', actions: ['a'], tradeoff: 't' }] } as AnalysisResponse;
  const v = emissionView(r);
  assert.deepEqual(v.rows.map(x => [x.species, x.status]), [['NOx', 'exceeded'], ['CO2', 'none']]);
  assert.equal(v.rows[1].concRefMgNm3, null); assert.equal(v.co2Intensity, 554); assert.equal(v.co2eqIntensity, null);
  assert.equal(v.diagnoses[0].actions[0], 'a'); assert.equal(v.noResult, false);
  assert.equal(emissionView({ ok: true } as AnalysisResponse).noResult, true);
});

test('effluentView maps streams, params and site', () => {
  const r = { ok: true, warnings: ['w'], site: { total_volume_m3: 2496, specific_effluent_m3_mwh: 0.83, ci_max: 1.5, ci_mean: 0.93, streams_exceeded: 1, streams_warning: 0, reuse_potential_m3: 0 },
    streams: [{ code: 'oily', stream_type: 'oily_water', status: 'exceeded', hours: 48, volume_m3: 96, mean_flow_m3_h: 2, worst_ratio: 1.5, thermal_load_kw: null, reuse_potential_m3: null,
      params: [{ param: 'oil_grease_mg_l', unit: 'mg/L', mean_fw: 15, max: 15, min: 15, load_kg_period: 1.44, limit: 10, worst_ratio: 1.5, exceed_fraction: 1 }],
      diagnoses: [{ code: 'EF-x', cause: 'Oil', evidence: 'e', actions: ['sep'], tradeoff: null }] }] } as unknown as AnalysisResponse;
  const v = effluentView(r);
  assert.equal(v.streams[0].params[0].status, 'exceeded'); assert.equal(v.streams[0].thermalLoadKw, null);
  assert.equal(v.site?.exceeded, 1); assert.deepEqual(v.warnings, ['w']);
  assert.equal(effluentView({ ok: true } as AnalysisResponse).site, null);
});

test('effluent column guess and check', () => {
  const codes = ['blowdown', 'oily'];
  assert.equal(guessEffluentColumn('blowdown.ph', codes), 'blowdown.ph');
  assert.equal(guessEffluentColumn('Blowdown.PH', codes), 'blowdown.ph');
  assert.equal(guessEffluentColumn('ghost.ph', codes), '');
  assert.equal(guessEffluentColumn('blowdown.nonsense', codes), '');
  assert.equal(guessEffluentColumn('oily_oil_grease_mg_l', codes), 'oily.oil_grease_mg_l');
  assert.equal(guessEffluentColumn('blowdown pH', codes), 'blowdown.ph');
  assert.equal(guessEffluentColumn('ph', codes), '');
  const c = checkEffluentColumns(['timestamp', 'blowdown.flow_m3_h', 'blowdown.ph', 'x.ph', 'oily.ph'], codes);
  assert.deepEqual(c.unknown, ['x.ph']); assert.deepEqual(c.streamsWithoutFlow, ['oily']);
  assert.equal(EFFLUENT_PARAMS.length, 22);
});

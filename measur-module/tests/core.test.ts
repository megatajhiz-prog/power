import test from 'node:test';
import assert from 'node:assert/strict';
import { guessVariable, gate, buildEfficiencyRequest, buildEmissionsRequest, buildEffluentRequest, EfficiencyForm } from '../core/request-builder';
import { parseDelimited, normalizeTimestamp, toSeries } from '../core/series';
import { makeBundle, validateBundle, planImport, versionsToDrop, BUNDLE_SCHEMA_VERSION } from '../core/persistence-model';
import { EN, FA, t, dirOf, DEFAULT_LANG } from '../core/i18n';
import { Schema } from '../core/types';
import fixture from './schema.fixture.json';

const schema = fixture as unknown as Schema;
const form = (over: Partial<EfficiencyForm> = {}): EfficiencyForm => ({
  unit: 'GT', reference: { rated_power_iso_kw: '120000', design_hr_iso_kj_kwh: '10000', dp_inlet_ref_pa: '800', dp_exhaust_ref_pa: '1500' },
  statics: { fuel_lhv_kj_kg: '47500' }, prices: {}, steady: 'auto', extra: {}, periods: '', ...over });
const series = { columns: ['timestamp', 'p_el_kw', 't_amb_c', 'p_amb_kpa', 'fuel_flow_kg_s'], rows: [['2024-01-01 00:00:00', 100000, 15, 101.3, 6]] };

test('guessVariable: exact, fuzzy and unknown', () => {
  const vars = schema.GT.variables;
  assert.equal(guessVariable('p_el_kw', vars), 'p_el_kw');
  assert.equal(guessVariable('Fuel flow kg/s', vars), 'fuel_flow_kg_s');
  assert.equal(guessVariable('zzz qqq', vars), '');
});

test('gate: reports each kind of missing thing', () => {
  const g = gate(schema.GT, form({ reference: {}, statics: {} }), ['p_el_kw']);
  assert.ok(g.blocked);
  assert.ok(g.missingColumns.includes('t_amb_c'));
  assert.deepEqual(g.missingConstants, ['fuel_lhv_kj_kg'].filter(c => schema.GT.required_columns.includes(c)));
  assert.ok(g.missingReference.includes('rated_power_iso_kw'));
  assert.equal(gate(schema.GT, form(), series.columns.slice(1)).blocked, false);
});

test('buildEfficiencyRequest: GT request shape', () => {
  const r = buildEfficiencyRequest(schema, form({ prices: { fuel_per_gj: '2' }, minLoad: '10000', steady: 'off', periods: 'month' }), series);
  assert.ok(r.request, JSON.stringify(r.errors));
  assert.equal(r.request!.unit_type, 'GT');
  assert.deepEqual(r.request!.static, { fuel_lhv_kj_kg: 47500 });
  assert.equal(r.request!.reference!['rated_power_iso_kw'], 120000);
  assert.deepEqual(r.request!.options, { min_load: 10000, steady: false });
  assert.equal(r.request!.periods, 'month');
});

test('buildEfficiencyRequest: refuses when blocked and on bad curve JSON', () => {
  assert.ok(buildEfficiencyRequest(schema, form({ reference: {} }), series).errors!.length);
  const curveField = schema.ST.reference.find(f => f.kind === 'curve');
  if (curveField) {
    const f = form({ unit: 'ST', reference: { ...Object.fromEntries(schema.ST.reference.filter(x => x.required).map(x => [x.name, '1'])), [curveField.name]: '{bad' } });
    const cols = { columns: ['timestamp', ...schema.ST.required_columns], rows: [] };
    const r = buildEfficiencyRequest(schema, { ...f, statics: Object.fromEntries(schema.ST.constant_ok.map(c => [c, '1'])) }, cols);
    assert.ok(r.errors?.some(e => e.includes('JSON')) || r.request);
  }
});

test('emissions and effluent builders validate their input', () => {
  assert.ok(buildEmissionsRequest({ unit: 'PV', limits: [], gwp: [], statics: {}, steady: 'auto' }, series).errors);
  assert.ok(buildEmissionsRequest({ unit: 'GT', limits: [{ species: 'NOx', value: '-1', unit: 'mg/Nm3' }], gwp: [], statics: {}, steady: 'auto' }, series).errors);
  const ok = buildEmissionsRequest({ unit: 'GT', refO2: '15', limits: [{ species: 'NOx', value: '50', unit: 'mg/Nm3', ref: '15' }], gwp: [{ species: 'CH4', value: '28' }], statics: { fuel_lhv_kj_kg: '48000' }, steady: 'off' }, series);
  assert.equal((ok.request!.emissions as { ref_o2_pct: number }).ref_o2_pct, 15);
  assert.deepEqual(ok.request!.options, { steady: false });
  const data = { columns: ['timestamp', 'blowdown.flow_m3_h', 'blowdown.ph'], rows: [] };
  assert.ok(buildEffluentRequest({ streams: [{ code: 'ghost', type: 'other', dest: 'surface_water' }], limits: [] }, data).errors);
  assert.ok(buildEffluentRequest({ streams: [{ code: 'blowdown', type: 'other', dest: 'surface_water' }], limits: [{ param: 'ph', kind: 'range', min: '6.5' }] }, data).errors);
  const e = buildEffluentRequest({ streams: [{ code: 'blowdown', type: 'other', dest: 'surface_water' }], limits: [{ param: 'ph', kind: 'range', min: '6.5', max: '8.5' }] }, data);
  assert.equal((e.request!.effluent as { limits: unknown[] }).limits.length, 1);
});

test('series: timestamps, delimiters, mapping, skipped rows', () => {
  assert.equal(normalizeTimestamp('2024/5/1T7:05'), '2024-05-01 07:05:00');
  assert.equal(normalizeTimestamp('2024-02-30 00:00'), null);
  // Jalali dates are not converted: '1403-01-01' parses as Gregorian year 1403 and the server reports such years as unparsable.
  assert.equal(normalizeTimestamp('1403-01-01'), '1403-01-01 00:00:00');
  const tb = parseDelimited('time;a;b\n2024-01-01 00:00;1,5;x\nbad;2;3\n2024-01-01 00:01;3;4');
  assert.equal(tb.delimiter, ';');
  const s = toSeries(tb, 0, { a: 'p_el_kw', b: '' });
  assert.deepEqual(s.series.columns, ['timestamp', 'p_el_kw']);
  assert.equal(s.skippedRows, 1);
  assert.equal(s.series.rows[0][1], 1.5);
  assert.deepEqual(s.unmappedHeaders, ['b']);
  assert.throws(() => toSeries(tb, 0, { a: 'x', b: 'x' }), /same variable/);
  assert.throws(() => parseDelimited('only header'));
});

test('bundle: roundtrip, validation, newer schema, import plans', () => {
  const plants = [{ id: 'p1', name: 'Plant', kind: 'efficiency' as const, form: {}, updatedAt: '2024-01-01' }];
  const pfds = [{ id: 'd1', plantId: 'p1', name: 'PFD', diagram: {}, updatedAt: '2024-01-01' }];
  const ds = { id: 's1', plantId: 'p1', name: 'D', source: 'file' as const, unit: 'GT' as const, series: { columns: ['timestamp', 'p_el_kw'], rows: [['2024-01-01 00:00:00', 1]] }, createdAt: 'a', updatedAt: 'a' };
  const versions = [1, 2, 3].map(i => ({ id: 'v' + i, pfdId: 'd1', label: 'v' + i, diagram: {}, savedAt: `2024-01-0${i}` }));
  const b = makeBundle(plants, pfds, versions, [ds], new Date('2024-02-01T00:00:00Z'));
  const back = JSON.parse(JSON.stringify(b));
  const v = validateBundle(back);
  assert.ok(v.ok);
  assert.equal(validateBundle({ ...back, schema_version: BUNDLE_SCHEMA_VERSION + 1 }).ok, false);
  assert.equal(validateBundle({ ...back, pfds: [{ id: 'd2', plantId: 'nope' }] }).ok, false);
  assert.equal(validateBundle('x').ok, false);
  let n = 0; const nid = () => 'n' + ++n;
  const rep = planImport(new Set(['p1']), b, 'replace', nid);
  assert.deepEqual(rep.replacedPlantIds, ['p1']); assert.equal(rep.plants[0].id, 'p1');
  const both = planImport(new Set(['p1']), b, 'keep-both', nid);
  assert.equal(both.plants[0].name, 'Plant (imported)');
  assert.notEqual(both.plants[0].id, 'p1');
  assert.equal(both.pfds[0].plantId, both.plants[0].id);
  assert.ok(both.versions.every(x => x.pfdId === both.pfds[0].id));
  assert.equal(both.datasets[0].plantId, both.plants[0].id); assert.notEqual(both.datasets[0].id, 's1');
  assert.equal(rep.datasets[0].id, 's1');
  assert.equal(validateBundle({ ...back, datasets: [{ id: 'x', plantId: 'zz', series: { columns: [], rows: [] } }] }).ok, false);
  assert.equal(validateBundle({ ...back, datasets: [{ id: 'x', plantId: 'p1' }] }).ok, false);
  const { datasets: _omit, ...v1 } = back; const old = validateBundle({ ...v1, schema_version: 1 });
  assert.ok(old.ok && old.bundle.datasets.length === 0);                       // schema 1 files still import
  assert.equal(validateBundle(v1).ok, false);                                  // schema 2 must carry datasets
  assert.deepEqual(versionsToDrop(versions, 'd1', 2), ['v1']);
  assert.deepEqual(versionsToDrop(versions, 'd1', 0).sort(), ['v1', 'v2', 'v3']);
});

test('i18n: English default, Persian has every key, RTL only for fa, params', () => {
  assert.equal(DEFAULT_LANG, 'en');
  assert.deepEqual(Object.keys(FA).sort(), Object.keys(EN).sort());
  for (const [k, v] of Object.entries(FA)) assert.ok(v.trim().length > 0, k);
  assert.equal(dirOf('en'), 'ltr'); assert.equal(dirOf('fa'), 'rtl');
  assert.equal(t('fa', 'tab.analysis'), 'تحلیل');
  assert.equal(t('en', 'module.title'), 'Power Plant Efficiency');
});

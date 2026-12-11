import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, ChildProcess } from 'node:child_process';
import { HttpEngine, EngineError } from '../core/engine';
import { buildEfficiencyRequest, buildEffluentRequest, buildEmissionsRequest, EfficiencyForm } from '../core/request-builder';
import { SeriesPayload } from '../core/types';
import { emissionView, effluentView } from '../core/env';

const repo = process.env['PPEE_REPO'] ?? '..';
const port = 18000 + Math.floor(Math.random() * 1000);
let proc: ChildProcess;

before(async () => {
  proc = spawn(process.env['PYTHON'] ?? 'python3', ['-m', 'powerplant.api', '--serve', String(port)], { cwd: repo, stdio: 'ignore' });
  const eng = new HttpEngine(`http://127.0.0.1:${port}`);
  for (let i = 0; i < 50; i++) { try { await eng.schema(); return; } catch { await new Promise(r => setTimeout(r, 200)); } }
  throw new Error('python server did not start');
});
after(() => { proc?.kill(); });

function gtSeries(n = 120): SeriesPayload {
  const rows: SeriesPayload['rows'] = [];
  for (let i = 0; i < n; i++) {
    const t = new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString().slice(0, 19).replace('T', ' ');
    rows.push([t, 100000 + Math.sin(i) * 300, 15 + Math.sin(i / 7) * .2, 101.3 + Math.sin(i / 5) * .02, 6 + Math.sin(i / 3) * .01]);
  }
  return { columns: ['timestamp', 'p_el_kw', 't_amb_c', 'p_amb_kpa', 'fuel_flow_kg_s'], rows };
}
const form: EfficiencyForm = { unit: 'GT', reference: { rated_power_iso_kw: '120000', design_hr_iso_kj_kwh: '10000', dp_inlet_ref_pa: '800', dp_exhaust_ref_pa: '1500' },
  statics: { fuel_lhv_kj_kg: '47500' }, prices: { fuel_per_gj: '2' }, minLoad: '10000', steady: 'off', extra: {}, periods: '' };

test('schema from the real service matches the committed fixture keys', async () => {
  const s = await new HttpEngine(`http://127.0.0.1:${port}`).schema();
  assert.deepEqual(Object.keys(s).sort(), ['CC', 'DG', 'GE', 'GT', 'HR', 'PV', 'SE', 'ST']);
});

test('GT analysis built by the TypeScript builder runs on the Python service', async () => {
  const eng = new HttpEngine(`http://127.0.0.1:${port}`);
  const b = buildEfficiencyRequest(await eng.schema(), form, gtSeries());
  assert.ok(b.request, JSON.stringify(b.errors));
  b.request!.options = { ...b.request!.options, flatline_n: 100000 };
  const r = await eng.analyze(b.request!);
  assert.equal(r.ok, true, r.error ?? "");
  assert.ok(typeof r.summary?.['eta_th'] === 'number' && r.summary!['eta_th']! > 0.2 && r.summary!['eta_th']! < 0.5);
});

test('service-side rejections come back as ok=false, not as exceptions', async () => {
  const eng = new HttpEngine(`http://127.0.0.1:${port}`);
  const r = await eng.analyze({ unit_type: 'GT', data: gtSeries(), reference: {} });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /rated_power_iso_kw|reference/i);
});

test('effluent request from the builder runs', async () => {
  const eng = new HttpEngine(`http://127.0.0.1:${port}`);
  const rows: SeriesPayload['rows'] = [];
  for (let i = 0; i < 24; i++) rows.push([`2024-03-01 ${String(i).padStart(2, '0')}:00:00`, 50, 7.5]);
  const b = buildEffluentRequest({ streams: [{ code: 'blowdown', type: 'cooling_tower_blowdown', dest: 'surface_water' }],
    limits: [{ param: 'ph', kind: 'range', min: '6.5', max: '8.5', stream: 'blowdown' }] },
    { columns: ['timestamp', 'blowdown.flow_m3_h', 'blowdown.ph'], rows });
  const r = await eng.analyze(b.request!);
  assert.equal(r.ok, true, r.error ?? "");
  assert.equal((r['streams'] as Array<{ status: string }>)[0].status, 'compliant');
});

test('unreachable service raises EngineError with a useful message', async () => {
  await assert.rejects(new HttpEngine('http://127.0.0.1:9').analyze({ unit_type: 'GT', data: { columns: [], rows: [] } }), (e: unknown) => e instanceof EngineError && /Cannot reach/.test((e as Error).message));
});

test('emissions request from the builder runs and maps to the view', async () => {
  const eng = new HttpEngine(`http://127.0.0.1:${port}`);
  const rows: SeriesPayload['rows'] = [];
  for (let i = 0; i < 60; i++) rows.push([new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString().slice(0, 19).replace('T', ' '),
    40 + Math.sin(i) * .3, 10 + Math.sin(i / 3) * .2, 14 + Math.sin(i / 5) * .05, 800000 + Math.sin(i) * 100, 100000 + Math.sin(i) * 50, 5.6 + Math.sin(i / 4) * .01]);
  const b = buildEmissionsRequest({ unit: 'GT', refO2: '15', fuel: 'natural_gas', annualHours: '8000', limits: [{ species: 'NOx', value: '50', unit: 'mg/Nm3', ref: '15' }],
    gwp: [], statics: { fuel_lhv_kj_kg: '48000', fuel_carbon_mass_frac: '0.75' }, steady: 'off' },
    { columns: ['timestamp', 'nox_ppm', 'co_ppm', 'o2_stack_pct', 'stack_flow_nm3_h', 'p_el_kw', 'fuel_flow_kg_s'], rows });
  b.request!.options = { ...b.request!.options, flatline_n: 100000 };
  const r = await eng.analyze(b.request!);
  assert.equal(r.ok, true, r.error ?? '');
  const v = emissionView(r);
  const nox = v.rows.find(x => x.species === 'NOx')!;
  assert.ok(nox.ratio !== null && nox.ratio > 1 && nox.status === 'exceeded');
  assert.ok(v.rows.some(x => x.species === 'CO2' && x.status === 'none'));
  assert.ok(v.co2Intensity !== null && v.co2Intensity > 300);
});

test('effluent response maps to the view with a site summary', async () => {
  const eng = new HttpEngine(`http://127.0.0.1:${port}`);
  const rows: SeriesPayload['rows'] = [];
  for (let i = 0; i < 24; i++) rows.push([`2024-03-01 ${String(i).padStart(2, '0')}:00:00`, 50 + (i % 3), 15 + (i % 2)]);
  const b = buildEffluentRequest({ streams: [{ code: 'oily', type: 'oily_water', dest: 'surface_water' }], limits: [{ param: 'oil_grease_mg_l', kind: 'max', max: '10' }], pElMwhPeriod: '100' },
    { columns: ['timestamp', 'oily.flow_m3_h', 'oily.oil_grease_mg_l'], rows });
  const v = effluentView(await eng.analyze(b.request!));
  assert.equal(v.streams[0].status, 'exceeded');
  assert.equal(v.streams[0].params[0].status, 'exceeded');
  assert.equal(v.site?.exceeded, 1);
});

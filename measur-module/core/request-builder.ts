import { AnalysisRequest, Periods, RefField, Schema, SeriesPayload, UnitSchema, UnitType, Variable } from './types';

const has = (v: unknown): boolean => v !== undefined && v !== null && String(v).trim() !== '';
const num = (v: unknown): number | null => { if (!has(v)) return null; const x = Number(v); return Number.isFinite(x) ? x : null; };

/** Map a column header to a catalogue variable: exact name first, then best word overlap. Returns '' when unsure. */
export function guessVariable(header: string, variables: Variable[]): string {
  const hl = header.toLowerCase().trim();
  const exact = variables.find(v => v.name === hl);
  if (exact) return exact.name;
  const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w.length > 1);
  const ht = words(header);
  if (!ht.length) return '';
  let best = '', bestScore = 0;
  for (const v of variables) {
    const vt = words(v.name.replace(/_/g, ' ') + ' ' + v.desc + ' ' + v.unit);
    const hit = ht.filter(w => vt.some(x => x === w || (w.length >= 3 && x.startsWith(w)))).length;
    const score = hit / ht.length + (v.required ? 0.01 : 0) - (v.category === 'static' ? 0.02 : 0);
    if (score > bestScore) { bestScore = score; best = v.name; }
  }
  return bestScore >= 0.6 ? best : '';
}

export interface EfficiencyForm {
  unit: UnitType;
  /** Raw form strings by reference field name; range fields hold [from, to]; curves hold JSON text. */
  reference: Record<string, string | string[]>;
  /** Constants used instead of a column (only names in schema.constant_ok). */
  statics: Record<string, string>;
  prices: { fuel_per_gj?: string; electricity_per_kwh?: string; water_per_m3?: string };
  minLoad?: string;
  steady: 'auto' | 'on' | 'off';
  extra: Record<string, string>;
  periods: Periods;
  /** id of the dataset (Baseline tab) the analysis uses */
  datasetId?: string;
}

export interface Gate {
  missingColumns: string[];      // required, not mapped and not allowed as a constant
  missingConstants: string[];    // required, not mapped, constant allowed but not given
  missingReference: string[];    // required reference fields not filled
  blocked: boolean;
}

export function gate(schema: UnitSchema, form: EfficiencyForm, mappedColumns: string[]): Gate {
  const have = new Set(mappedColumns);
  const absent = schema.required_columns.filter(c => !have.has(c));
  const missingColumns = absent.filter(c => !schema.constant_ok.includes(c));
  const missingConstants = absent.filter(c => schema.constant_ok.includes(c) && num(form.statics[c]) === null);
  const missingReference = schema.reference.filter(f => f.required && !refFilled(f, form.reference[f.name])).map(f => f.name);
  return { missingColumns, missingConstants, missingReference,
    blocked: !!(missingColumns.length || missingConstants.length || missingReference.length) };
}

function refFilled(f: RefField, v: string | string[] | undefined): boolean {
  if (f.kind === 'number') return num(v) !== null;
  if (f.kind === 'range') return Array.isArray(v) && num(v[0]) !== null && num(v[1]) !== null;
  return has(v);
}

export type BuildResult = { request: AnalysisRequest; errors?: undefined } | { request?: undefined; errors: string[] };

export function buildEfficiencyRequest(schemas: Schema, form: EfficiencyForm, data: SeriesPayload): BuildResult {
  const schema = schemas[form.unit];
  const g = gate(schema, form, data.columns.slice(1));
  if (g.blocked) {
    return { errors: [
      ...g.missingColumns.map(c => `column not mapped: ${c}`),
      ...g.missingConstants.map(c => `constant needed: ${c}`),
      ...g.missingReference.map(c => `reference value needed: ${c}`)] };
  }
  const reference: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of schema.reference) {
    const v = form.reference[f.name];
    if (f.kind === 'number') { const x = num(v); if (x !== null) reference[f.name] = x; }
    else if (f.kind === 'text') { if (has(v)) reference[f.name] = String(v).trim(); }
    else if (f.kind === 'range') {
      if (Array.isArray(v) && num(v[0]) !== null && num(v[1]) !== null) reference[f.name] = [num(v[0]), num(v[1])];
    } else if (has(v)) {
      try { reference[f.name] = JSON.parse(String(v)); } catch { errors.push(`${f.name}: not valid JSON`); }
    }
  }
  if (errors.length) return { errors };
  const req: AnalysisRequest = { unit_type: form.unit, data, reference, periods: form.periods || null, options: {} };
  const statics: Record<string, number> = {};
  for (const c of schema.constant_ok) {
    const x = num(form.statics[c]);
    if (x !== null && !data.columns.includes(c)) statics[c] = x;
  }
  if (Object.keys(statics).length) req.static = statics;
  const prices: Record<string, number> = {};
  for (const [k, v] of Object.entries(form.prices)) { const x = num(v); if (x !== null) prices[k] = x; }
  if (Object.keys(prices).length) req.prices = prices;
  const ml = num(form.minLoad); if (ml !== null) req.options!.min_load = ml;
  if (form.steady === 'off') req.options!.steady = false; else if (form.steady === 'on') req.options!.steady = true;
  const extra: Record<string, number> = {};
  for (const k of schema.extra_kwargs) { const x = num(form.extra[k]); if (x !== null) extra[k] = x; }
  if (Object.keys(extra).length) req.analysis = extra;
  return { request: req };
}

// --------------------------------------------------------------------------- emissions / effluent
export interface EmissionLimitForm { species: string; value: string; unit: string; ref?: string; std?: string; }
export interface EmissionsForm {
  unit: UnitType; refO2?: string; fuel?: string; annualHours?: string; h2oFrac?: string; wet?: boolean;
  limits: EmissionLimitForm[]; gwp: Array<{ species: string; value: string }>; statics: Record<string, string>;
  steady: 'auto' | 'on' | 'off';
}
export const EMISSION_UNITS: UnitType[] = ['GT', 'ST', 'CC', 'HR', 'DG'];

export function buildEmissionsRequest(form: EmissionsForm, data: SeriesPayload): BuildResult {
  if (!EMISSION_UNITS.includes(form.unit)) return { errors: [`emissions are not defined for unit ${form.unit}`] };
  const errors: string[] = [];
  const limits = form.limits.map((l, i) => {
    const v = num(l.value);
    if (v === null || !(v > 0)) errors.push(`limit ${i + 1}: value must be a positive number`);
    const o: Record<string, unknown> = { species: l.species, value: v, unit: l.unit };
    const r = num(l.ref); if (r !== null) o['ref_o2_pct'] = r;
    if (has(l.std)) o['standard_name'] = l.std;
    return o;
  });
  if (errors.length) return { errors };
  const cfg: Record<string, unknown> = {};
  if (limits.length) cfg['limits'] = limits;
  const n = (k: string, v: unknown) => { const x = num(v); if (x !== null) cfg[k] = x; };
  n('ref_o2_pct', form.refO2); n('annual_hours', form.annualHours); n('h2o_frac', form.h2oFrac);
  if (has(form.fuel)) cfg['fuel'] = form.fuel;
  if (form.wet) cfg['gas_is_wet'] = true;
  const gwp: Record<string, number> = {};
  for (const g of form.gwp) { const x = num(g.value); if (has(g.species) && x !== null) gwp[g.species] = x; }
  if (Object.keys(gwp).length) cfg['gwp'] = gwp;
  const req: AnalysisRequest = { analysis_kind: 'emissions', unit_type: form.unit, data, emissions: cfg, options: {} };
  const st: Record<string, number> = {};
  for (const [k, v] of Object.entries(form.statics)) { const x = num(v); if (x !== null && !data.columns.includes(k)) st[k] = x; }
  if (Object.keys(st).length) req.static = st;
  if (form.steady === 'off') req.options!.steady = false; else if (form.steady === 'on') req.options!.steady = true;
  return { request: req };
}

export interface StreamForm { code: string; type: string; dest: string; receivingTempC?: string; recoverableFrac?: string; }
export interface EffluentLimitForm { param: string; kind: 'max' | 'min' | 'range' | 'delta_t'; min?: string; max?: string; dest?: string; stream?: string; std?: string; }
export interface EffluentForm { streams: StreamForm[]; limits: EffluentLimitForm[]; warnAt?: string; pElMwhPeriod?: string; }

export function buildEffluentRequest(form: EffluentForm, data: SeriesPayload): BuildResult {
  const streams = form.streams.filter(s => s.code && data.columns.includes(s.code + '.flow_m3_h')).map(s => {
    const o: Record<string, unknown> = { code: s.code, stream_type: s.type, destination: s.dest };
    const t = num(s.receivingTempC); if (t !== null) o['receiving_temp_c'] = t;
    const r = num(s.recoverableFrac); if (r !== null) o['recoverable_frac'] = r;
    return o;
  });
  if (!streams.length) return { errors: ['no stream has a flow column (<code>.flow_m3_h)'] };
  const errors: string[] = [];
  const limits = form.limits.map((l, i) => {
    const o: Record<string, unknown> = { param: l.kind === 'delta_t' ? 'temp_c' : l.param, kind: l.kind, destination: l.dest || 'surface_water' };
    const lo = num(l.min), hi = num(l.max);
    if (lo !== null) o['limit_min'] = lo;
    if (hi !== null) o['limit_max'] = hi;
    const ok = l.kind === 'max' ? hi !== null : l.kind === 'min' ? lo !== null : l.kind === 'delta_t' ? hi !== null : lo !== null && hi !== null;
    if (!ok) errors.push(`limit ${i + 1}: the value(s) required by kind '${l.kind}' are empty`);
    if (l.stream) o['stream'] = l.stream;
    if (has(l.std)) o['standard_name'] = l.std;
    return o;
  });
  if (errors.length) return { errors };
  const cfg: Record<string, unknown> = { streams, limits };
  const w = num(form.warnAt); if (w !== null) cfg['warn_at'] = w;
  const p = num(form.pElMwhPeriod); if (p !== null) cfg['p_el_mwh_period'] = p;
  return { request: { analysis_kind: 'effluent', data, effluent: cfg } };
}

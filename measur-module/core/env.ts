import { AnalysisResponse } from './types';

/** Catalogues and result views for the emissions and effluent tabs (framework-free). Mirrors powerplant/variables.py and modules/emissions.py. */
export const EMISSION_SPECIES = ['NOx', 'CO', 'SO2', 'NH3'] as const;
export const EMISSION_LIMIT_UNITS = ['mg/Nm3', 'g/kWh', 't/yr'] as const;
export const EMISSION_FUELS = ['natural_gas'] as const;
export const GWP_SPECIES = ['CH4', 'N2O'] as const;
export const EMISSION_STATIC_CONSTANTS = ['fuel_lhv_kj_kg', 'fuel_carbon_mass_frac', 'fuel_sulfur_mass_frac'] as const;

export const EFFLUENT_PARAMS: ReadonlyArray<readonly [string, string, string]> = [
  ['flow_m3_h', 'Flow', 'm3/h'], ['ph', 'pH', '-'], ['temp_c', 'Temperature', 'degC'], ['conductivity_us_cm', 'Conductivity', 'uS/cm'],
  ['tds_mg_l', 'Total dissolved solids', 'mg/L'], ['tss_mg_l', 'Total suspended solids', 'mg/L'], ['cod_mg_l', 'Chemical oxygen demand', 'mg/L'],
  ['bod_mg_l', 'Biochemical oxygen demand', 'mg/L'], ['oil_grease_mg_l', 'Oil and grease', 'mg/L'], ['chloride_mg_l', 'Chloride', 'mg/L'],
  ['sulfate_mg_l', 'Sulfate', 'mg/L'], ['phosphate_mg_l', 'Phosphate (as PO4)', 'mg/L'], ['ammonia_mg_l', 'Ammonia (as N)', 'mg/L'],
  ['residual_chlorine_mg_l', 'Residual chlorine / oxidant', 'mg/L'], ['hardness_mg_l', 'Total hardness (as CaCO3)', 'mg/L'], ['zn_mg_l', 'Zinc', 'mg/L'],
  ['cr_mg_l', 'Chromium (total)', 'mg/L'], ['cu_mg_l', 'Copper', 'mg/L'], ['fe_mg_l', 'Iron', 'mg/L'], ['ni_mg_l', 'Nickel', 'mg/L'],
  ['pb_mg_l', 'Lead', 'mg/L'], ['cd_mg_l', 'Cadmium', 'mg/L'],
];
export const STREAM_TYPES = ['cooling_tower_blowdown', 'boiler_blowdown', 'demin_regeneration', 'ro_reject', 'compressor_wash', 'chemical_cleaning',
  'oily_water', 'closed_cooling_leak', 'pv_wash', 'sanitary', 'stormwater', 'other'] as const;
export const DESTINATIONS = ['surface_water', 'sewer', 'soil_absorption', 'irrigation', 'reuse', 'evaporation_pond', 'other'] as const;
export const LIMIT_KINDS = ['max', 'min', 'range', 'delta_t'] as const;

export type Status = 'compliant' | 'warning' | 'exceeded' | 'none';
/** ratio = value / limit. No limit -> 'none'. warnAt defaults to 0.9 like the Python module. */
export function statusOf(ratio: number | null | undefined, warnAt = 0.9): Status {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return 'none';
  return ratio > 1 ? 'exceeded' : ratio >= warnAt ? 'warning' : 'compliant';
}

export interface EmissionRow {
  species: string; method: string; concRefMgNm3: number | null; refO2Pct: number | null; massKgH: number | null; specificGkWh: number | null;
  annualT: number | null; uncertaintyRel: number | null; limit: number | null; limitUnit: string | null; ratio: number | null; standard: string | null; status: Status;
}
export interface Diagnosis { code: string; cause: string; evidence: string; actions: string[]; tradeoff: string | null }
export interface EmissionView { rows: EmissionRow[]; co2Intensity: number | null; co2eqIntensity: number | null; notes: string[]; diagnoses: Diagnosis[]; noResult: boolean }

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const s = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const diag = (d: unknown): Diagnosis => { const o = d as Record<string, unknown>; return { code: String(o['code'] ?? ''), cause: String(o['cause'] ?? ''), evidence: String(o['evidence'] ?? ''),
  actions: Array.isArray(o['actions']) ? o['actions'].map(String) : [], tradeoff: s(o['tradeoff']) }; };

export function emissionView(r: AnalysisResponse, warnAt = 0.9): EmissionView {
  const table = Array.isArray(r.table) ? r.table : [];
  const rows = table.map(t => ({
    species: String(t['species']), method: String(t['method'] ?? ''), concRefMgNm3: n(t['conc_ref_mg_nm3']), refO2Pct: n(t['ref_o2_pct']), massKgH: n(t['mass_kg_h']),
    specificGkWh: n(t['specific_g_kwh']), annualT: n(t['annual_t']), uncertaintyRel: n(t['uncertainty_rel']), limit: n(t['limit']), limitUnit: s(t['limit_unit']),
    ratio: n(t['compliance_ratio']), standard: s(t['standard']), status: statusOf(n(t['compliance_ratio']), warnAt) }));
  return { rows, co2Intensity: n(r['co2_intensity_kg_mwh']), co2eqIntensity: n(r['co2eq_intensity_kg_mwh']),
    notes: Array.isArray(r['notes']) ? (r['notes'] as unknown[]).map(String) : [], diagnoses: Array.isArray(r.diagnoses) ? r.diagnoses.map(diag) : [], noResult: !rows.length };
}

export interface ParamRow { param: string; unit: string; mean: number | null; max: number | null; min: number | null; loadKgPeriod: number | null; limit: number | null; worstRatio: number | null; exceedFraction: number | null; status: Status }
export interface StreamView { code: string; type: string; status: string; hours: number | null; volumeM3: number | null; meanFlow: number | null; worstRatio: number | null;
  thermalLoadKw: number | null; reusePotentialM3: number | null; params: ParamRow[]; diagnoses: Diagnosis[] }
export interface SiteView { totalVolumeM3: number | null; specificM3PerMwh: number | null; ciMax: number | null; ciMean: number | null; exceeded: number; warning: number; reusePotentialM3: number | null }
export interface EffluentView { streams: StreamView[]; site: SiteView | null; warnings: string[] }

export function effluentView(r: AnalysisResponse, warnAt = 0.9): EffluentView {
  const streams = (Array.isArray(r['streams']) ? r['streams'] as Array<Record<string, unknown>> : []).map(st => ({
    code: String(st['code']), type: String(st['stream_type'] ?? ''), status: String(st['status'] ?? ''), hours: n(st['hours']), volumeM3: n(st['volume_m3']), meanFlow: n(st['mean_flow_m3_h']),
    worstRatio: n(st['worst_ratio']), thermalLoadKw: n(st['thermal_load_kw']), reusePotentialM3: n(st['reuse_potential_m3']),
    params: (Array.isArray(st['params']) ? st['params'] as Array<Record<string, unknown>> : []).map(p => ({
      param: String(p['param']), unit: String(p['unit'] ?? ''), mean: n(p['mean_fw']), max: n(p['max']), min: n(p['min']), loadKgPeriod: n(p['load_kg_period']),
      limit: n(p['limit']), worstRatio: n(p['worst_ratio']), exceedFraction: n(p['exceed_fraction']), status: statusOf(n(p['worst_ratio']), warnAt) })),
    diagnoses: Array.isArray(st['diagnoses']) ? (st['diagnoses'] as unknown[]).map(diag) : [] }));
  const site = r['site'] as Record<string, unknown> | undefined;
  return { streams, warnings: Array.isArray(r['warnings']) ? (r['warnings'] as unknown[]).map(String) : [],
    site: site ? { totalVolumeM3: n(site['total_volume_m3']), specificM3PerMwh: n(site['specific_effluent_m3_mwh']), ciMax: n(site['ci_max']), ciMean: n(site['ci_mean']),
      exceeded: n(site['streams_exceeded']) ?? 0, warning: n(site['streams_warning']) ?? 0, reusePotentialM3: n(site['reuse_potential_m3']) } : null };
}

const PARAM_CODES = EFFLUENT_PARAMS.map(p => p[0]);
/** "Blowdown pH" / "blowdown.ph" / "oily_oil_grease_mg_l" -> "<code>.<param>" when exactly one stream and one parameter fit, else ''. */
export function guessEffluentColumn(header: string, codes: string[]): string {
  const h = header.trim().toLowerCase();
  const dot = /^([a-z0-9_]+)\.([a-z0-9_]+)$/.exec(h);
  if (dot) return codes.includes(dot[1]) && PARAM_CODES.includes(dot[2]) ? h : '';
  const code = codes.filter(c => h.includes(c.toLowerCase()));
  const rest = code.length === 1 ? h.replace(code[0].toLowerCase(), ' ') : h;
  const words = rest.replace(/[^a-z0-9]+/g, ' ').trim();
  const hit = EFFLUENT_PARAMS.filter(([c, label]) => c === words.replace(/ /g, '_') || label.toLowerCase() === words);
  return code.length === 1 && hit.length === 1 ? `${code[0]}.${hit[0][0]}` : '';
}

/** Columns the request needs: every stream must have flow_m3_h. Returns what is wrong with the mapped columns of a dataset. */
export function checkEffluentColumns(columns: string[], codes: string[]): { unknown: string[]; streamsWithoutFlow: string[] } {
  const cols = columns.slice(1);
  const valid = new Set(codes.flatMap(c => PARAM_CODES.map(p => `${c}.${p}`)));
  return { unknown: cols.filter(c => !valid.has(c)), streamsWithoutFlow: codes.filter(c => !cols.includes(`${c}.flow_m3_h`)) };
}

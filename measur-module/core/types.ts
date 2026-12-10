/** Shapes shared by the plant-efficiency module. Framework-free (no Angular imports) so they can be unit-tested with plain tsc/node. */

export type UnitType = 'GT' | 'ST' | 'CC' | 'HR' | 'DG' | 'GE' | 'SE' | 'PV';
export type AnalysisKind = 'efficiency' | 'emissions' | 'effluent';
export type Periods = '' | 'day' | 'month' | 'year';

export interface RefField {
  name: string;
  kind: 'number' | 'text' | 'range' | 'curve';
  required: boolean;
  default: unknown;
  help: string;
}
export interface Variable { name: string; desc: string; unit: string; category: string; required: boolean; }
export interface UnitSchema {
  label: string;
  reference_required: boolean;
  reference: RefField[];
  required_columns: string[];
  constant_ok: string[];
  variables: Variable[];
  extra_kwargs: string[];
  power_col: string;
  steady_default: boolean | null;
}
export type Schema = Record<UnitType, UnitSchema>;

/** Time series as the API wants it: first column is the timestamp ("YYYY-MM-DD HH:MM:SS", UTC). */
export interface SeriesPayload { columns: string[]; rows: Array<Array<string | number | null>>; }

export interface AnalysisRequest {
  analysis_kind?: AnalysisKind;
  unit_type?: UnitType;
  data: SeriesPayload;
  static?: Record<string, number>;
  reference?: Record<string, unknown>;
  prices?: Record<string, number>;
  options?: { min_load?: number; steady?: boolean; flatline_n?: number };
  analysis?: Record<string, number>;
  periods?: Periods | null;
  emissions?: Record<string, unknown>;
  effluent?: Record<string, unknown>;
}

export interface IngestReport { n_rows?: number; n_used?: number; warnings?: string[]; [k: string]: unknown; }
export interface AnalysisResponse {
  ok: boolean;
  error?: string;
  mode?: 'single' | 'periods';
  analysis_kind?: AnalysisKind;
  unit_type?: UnitType;
  report?: IngestReport;
  summary?: Record<string, number | null>;
  gap?: Record<string, number | null>;
  uncertainty?: Record<string, number | null>;
  diagnoses?: unknown[];
  assumptions?: string[];
  table?: Array<Record<string, unknown>>;
  [k: string]: unknown;
}

import { SeriesPayload } from './types';
import { ParsedTable, normalizeTimestamp } from './series';

/**
 * Data-entry logic for the baseline tab, framework-free: grid -> table (Excel), manual grid -> series, clean-up
 * (sort / de-duplicate), summary, range filter, merge, and the online (live) config + ring buffer.
 * Timestamps are "YYYY-MM-DD HH:MM:SS" (naive UTC, Gregorian), which sort correctly as strings.
 */

export type Cell = string | number | Date | boolean | null | undefined;

const p2 = (n: number) => String(n).padStart(2, '0');
export function formatTimestamp(d: Date): string {
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}
const toMs = (ts: string) => Date.parse(ts.replace(' ', 'T') + 'Z');

/** Excel serial day number (1900 system, with the 1900 leap-year quirk) -> timestamp; null when not a plausible date (1990..2200). */
export function excelSerialToTimestamp(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 32874 || serial > 109574) return null;
  return formatTimestamp(new Date(Math.round((serial - 25569) * 86400) * 1000));
}

/** Spreadsheet grid (as read by the xlsx library with cellDates) -> the same ParsedTable the CSV path produces. Blank rows are dropped. */
export function gridToTable(grid: Cell[][], timeColumn = 0): ParsedTable {
  const rows = grid.filter(r => r.some(c => c !== null && c !== undefined && String(c).trim() !== ''));
  if (rows.length < 2) throw new Error('need a header line and at least one data line');
  const text = (c: Cell, isTime: boolean): string => {
    if (c === null || c === undefined) return '';
    if (c instanceof Date) return formatTimestamp(c);
    if (typeof c === 'number') return isTime ? (excelSerialToTimestamp(c) ?? String(c)) : String(c);
    return String(c).trim();
  };
  const header = rows[0].map(c => text(c, false));
  return { header, rows: rows.slice(1).map(r => header.map((_, i) => text(r[i], i === timeColumn))), delimiter: 'xlsx' };
}

// ---------------------------------------------------------------- manual entry
export interface CellError { row: number; col: number; reason: 'timestamp' | 'number' | 'duplicate-timestamp' }

/** n timestamps from `start`, `stepSeconds` apart (helper so the user types only the first time and the step). */
export function generateTimestamps(start: string, stepSeconds: number, n: number): string[] {
  const t0 = normalizeTimestamp(start);
  if (!t0 || !(stepSeconds > 0) || !(n > 0) || n > 1_000_000) return [];
  const ms = toMs(t0);
  return Array.from({ length: n }, (_, i) => formatTimestamp(new Date(ms + i * stepSeconds * 1000)));
}

/** cells[row][0] = timestamp text, cells[row][k] = value text of columns[k]. Fully blank rows are ignored; bad cells are listed, not guessed. */
export function manualToSeries(columns: string[], cells: string[][]): { series: SeriesPayload; errors: CellError[] } {
  const errors: CellError[] = [];
  const rows: SeriesPayload['rows'] = [];
  const seen = new Set<string>();
  cells.forEach((r, ri) => {
    if (r.every(c => (c ?? '').trim() === '')) return;
    const ts = normalizeTimestamp(r[0] ?? '');
    let keep = !!ts;
    if (!ts) errors.push({ row: ri, col: 0, reason: 'timestamp' });
    else if (seen.has(ts)) { errors.push({ row: ri, col: 0, reason: 'duplicate-timestamp' }); keep = false; }
    else seen.add(ts);
    const vals = columns.slice(1).map((_, k) => {
      const raw = (r[k + 1] ?? '').trim().replace(',', '.');
      if (raw === '') return null;
      const v = Number(raw);
      if (!Number.isFinite(v)) { errors.push({ row: ri, col: k + 1, reason: 'number' }); return null; }
      return v;
    });
    if (ts && keep) rows.push([ts, ...vals]);
  });
  return { series: { columns: [...columns], rows }, errors };
}

// ---------------------------------------------------------------- clean-up, summary, filter, merge
export interface CleanReport { sorted: boolean; duplicatesDropped: number; }

/** Sort by time and drop repeated timestamps (the later row wins). Never changes values. */
export function cleanSeries(s: SeriesPayload): { series: SeriesPayload; report: CleanReport } {
  let sorted = false;
  for (let i = 1; i < s.rows.length; i++) if ((s.rows[i][0] as string) < (s.rows[i - 1][0] as string)) { sorted = true; break; }
  const byTs = new Map<string, SeriesPayload['rows'][number]>();
  for (const r of s.rows) byTs.set(r[0] as string, r);
  const rows = [...byTs.values()].sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1));
  return { series: { columns: s.columns, rows }, report: { sorted, duplicatesDropped: s.rows.length - rows.length } };
}

export interface ColumnStat { name: string; missing: number; missingPct: number; min: number | null; max: number | null; }
export interface DataSummary {
  rows: number; start: string | null; end: string | null;
  /** median spacing between consecutive rows, seconds */
  stepSeconds: number | null;
  /** true when more than 5 % of the gaps differ from the median step by more than 50 % */
  irregular: boolean;
  columns: ColumnStat[];
}

export function summarize(s: SeriesPayload): DataSummary {
  const n = s.rows.length;
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) gaps.push((toMs(s.rows[i][0] as string) - toMs(s.rows[i - 1][0] as string)) / 1000);
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const step = sortedGaps.length ? sortedGaps[Math.floor(sortedGaps.length / 2)] : null;
  const irregular = step !== null && step > 0 && gaps.filter(g => Math.abs(g - step) > 0.5 * step).length > 0.05 * gaps.length;
  const columns = s.columns.slice(1).map((name, k) => {
    let missing = 0, min = Infinity, max = -Infinity;
    for (const r of s.rows) {
      const v = r[k + 1];
      if (typeof v !== 'number' || !Number.isFinite(v)) { missing++; continue; }
      if (v < min) min = v; if (v > max) max = v;
    }
    return { name, missing, missingPct: n ? (100 * missing) / n : 0, min: min === Infinity ? null : min, max: max === -Infinity ? null : max };
  });
  return { rows: n, start: n ? (s.rows[0][0] as string) : null, end: n ? (s.rows[n - 1][0] as string) : null, stepSeconds: step, irregular, columns };
}

/** Keep rows with from <= t <= to. A date-only `to` ("2024-06-30") includes that whole day. Empty/invalid bound = open. */
export function filterRange(s: SeriesPayload, from?: string, to?: string): SeriesPayload {
  const lo = from ? normalizeTimestamp(from) : null;
  let hi = to ? normalizeTimestamp(to) : null;
  if (hi && to && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(to.trim())) hi = hi.slice(0, 10) + ' 23:59:59';
  return { columns: s.columns, rows: s.rows.filter(r => (!lo || (r[0] as string) >= lo) && (!hi || (r[0] as string) <= hi)) };
}

/** Union of columns and rows (same timestamp = same row); a non-null value in `b` overrides `a`. Result is sorted. */
export function mergeSeries(a: SeriesPayload, b: SeriesPayload): SeriesPayload {
  const columns = [...a.columns];
  for (const c of b.columns.slice(1)) if (!columns.includes(c)) columns.push(c);
  const byTs = new Map<string, Array<string | number | null>>();
  const put = (src: SeriesPayload, overwrite: boolean) => {
    const idx = src.columns.map(c => columns.indexOf(c));
    for (const r of src.rows) {
      const ts = r[0] as string;
      const row = byTs.get(ts) ?? [ts, ...columns.slice(1).map(() => null)];
      for (let k = 1; k < idx.length; k++) if (r[k] !== null && r[k] !== undefined && (overwrite || row[idx[k]] === null)) row[idx[k]] = r[k];
      byTs.set(ts, row);
    }
  };
  put(a, false); put(b, true);
  return { columns, rows: [...byTs.values()].sort((x, y) => ((x[0] as string) < (y[0] as string) ? -1 : 1)) as SeriesPayload['rows'] };
}

// ---------------------------------------------------------------- online (live) connection
export type OnlineProtocol = 'opcua' | 'mqtt';
export const DEFAULT_INTERVAL_MS = 1000;
export const MIN_INTERVAL_MS = 100;
export const DEFAULT_LIVE_MAX_ROWS = 100_000;

export interface OnlinePoint { column: string; /** OPC UA NodeId or MQTT topic */ address: string; }
export interface OnlineConfig {
  protocol: OnlineProtocol;
  endpoint: string;
  points: OnlinePoint[];
  /** sampling interval, ms; default 1 s, editable */
  intervalMs: number;
  maxRows: number;
}
export const defaultOnlineConfig = (protocol: OnlineProtocol = 'opcua'): OnlineConfig =>
  ({ protocol, endpoint: '', points: [], intervalMs: DEFAULT_INTERVAL_MS, maxRows: DEFAULT_LIVE_MAX_ROWS });

export function validateOnlineConfig(c: OnlineConfig, catalogue: string[]): string[] {
  const e: string[] = [];
  if (c.protocol === 'opcua' && !/^opc\.tcp:\/\/\S+$/.test(c.endpoint.trim())) e.push('endpoint must look like opc.tcp://host:4840');
  if (c.protocol === 'mqtt' && !/^((mqtts?|wss?|tcp):\/\/)?[^\s/:]+(:\d+)?(\/\S*)?$/.test(c.endpoint.trim())) e.push('endpoint must be host[:port] or mqtt://host:1883');
  if (!(c.intervalMs >= MIN_INTERVAL_MS)) e.push(`interval must be at least ${MIN_INTERVAL_MS} ms`);
  if (!(c.maxRows >= 10)) e.push('buffer must hold at least 10 rows');
  if (!c.points.length) e.push('map at least one point');
  const cols = new Set<string>();
  c.points.forEach((p, i) => {
    if (!catalogue.includes(p.column)) e.push(`point ${i + 1}: '${p.column}' is not a variable of this unit`);
    if (cols.has(p.column)) e.push(`point ${i + 1}: '${p.column}' is mapped twice`);
    cols.add(p.column);
    if (!p.address.trim()) e.push(`point ${i + 1}: address is empty`);
  });
  return e;
}

/** What a live bridge hands over: one time-stamped sample of some columns. */
export interface LiveSample { timestamp: string; values: Record<string, number | null>; }

/** Implemented outside the browser sandbox (Electron main process or a local service); this build only defines the contract. */
export interface LiveBridge {
  start(config: OnlineConfig, onSample: (s: LiveSample) => void, onError: (message: string) => void): Promise<() => Promise<void>>;
}

/** Bounded buffer: the oldest rows fall out first and are counted, never silently. */
export class LiveBuffer {
  private cols: string[];
  private rows: SeriesPayload['rows'] = [];
  dropped = 0;
  constructor(columns: string[], readonly maxRows = DEFAULT_LIVE_MAX_ROWS) { this.cols = ['timestamp', ...columns]; }
  push(s: LiveSample): boolean {
    const ts = normalizeTimestamp(s.timestamp);
    if (!ts) return false;
    const last = this.rows.length ? (this.rows[this.rows.length - 1][0] as string) : null;
    if (last !== null && ts <= last) return false;      // out-of-order or repeated stamp: ignore
    this.rows.push([ts, ...this.cols.slice(1).map(c => { const v = s.values[c]; return typeof v === 'number' && Number.isFinite(v) ? v : null; })]);
    if (this.rows.length > this.maxRows) { this.rows.shift(); this.dropped++; }
    return true;
  }
  get length() { return this.rows.length; }
  toSeries(): SeriesPayload { return { columns: [...this.cols], rows: this.rows.map(r => [...r]) }; }
  clear() { this.rows = []; this.dropped = 0; }
}

/** Keep the timestamp and only the columns whose name is in `names` (a unit's variable catalogue); a dataset can then serve any unit. */
export function restrictToCatalogue(s: SeriesPayload, names: Iterable<string>): SeriesPayload {
  const ok = new Set(names);
  const keep = s.columns.map((c, i) => (i === 0 || ok.has(c) ? i : -1)).filter(i => i >= 0);
  return { columns: keep.map(i => s.columns[i]), rows: s.rows.map(r => keep.map(i => r[i])) };
}

import { SeriesPayload } from './types';

export interface ParsedTable { header: string[]; rows: string[][]; delimiter: string; }

export function parseDelimited(text: string): ParsedTable {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length < 2) throw new Error('need a header line and at least one data line');
  const first = lines[0];
  const delimiter = first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',';
  const split = (l: string) => l.split(delimiter).map(c => c.trim());
  return { header: split(first), rows: lines.slice(1).map(split), delimiter };
}

const TS = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:Z)?$/;
/** "2024-05-01 12:00[:00]" / "2024/5/1T12:00" -> "2024-05-01 12:00:00" (naive UTC, as the API expects). Gregorian only. */
export function normalizeTimestamp(s: string): string | null {
  const m = TS.exec(s.trim());
  if (!m) return null;
  const [y, mo, d, h = '0', mi = '0', se = '0'] = m.slice(1);
  const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +mo - 1 || dt.getUTCDate() !== +d || +h > 23 || +mi > 59 || +se > 59) return null;
  return dt.toISOString().slice(0, 19).replace('T', ' ');
}

export interface SeriesResult { series: SeriesPayload; skippedRows: number; unmappedHeaders: string[]; }

/** mapping: header text -> catalogue variable name ('' = ignore). Rows with an unparsable timestamp are skipped and counted. */
export function toSeries(table: ParsedTable, timeColumn: number, mapping: Record<string, string>): SeriesResult {
  const cols: Array<{ idx: number; name: string }> = [];
  const unmapped: string[] = [];
  table.header.forEach((h, i) => {
    if (i === timeColumn) return;
    const name = mapping[h];
    if (name) cols.push({ idx: i, name }); else unmapped.push(h);
  });
  if (new Set(cols.map(c => c.name)).size !== cols.length) throw new Error('two columns are mapped to the same variable');
  const rows: SeriesResult['series']['rows'] = [];
  let skipped = 0;
  for (const r of table.rows) {
    const t = normalizeTimestamp(r[timeColumn] ?? '');
    if (!t) { skipped++; continue; }
    rows.push([t, ...cols.map(c => { const v = parseFloat((r[c.idx] ?? '').replace(',', '.')); return Number.isFinite(v) ? v : null; })]);
  }
  return { series: { columns: ['timestamp', ...cols.map(c => c.name)], rows }, skippedRows: skipped, unmappedHeaders: unmapped };
}

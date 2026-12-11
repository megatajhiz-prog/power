import test from 'node:test';
import assert from 'node:assert/strict';
import { gridToTable, excelSerialToTimestamp, generateTimestamps, manualToSeries, cleanSeries, summarize, filterRange, mergeSeries,
  defaultOnlineConfig, validateOnlineConfig, LiveBuffer, DEFAULT_INTERVAL_MS } from '../core/dataset';
import { toSeries } from '../core/series';
import { SeriesPayload } from '../core/types';

const S = (rows: Array<Array<string | number | null>>, cols = ['timestamp', 'a', 'b']): SeriesPayload =>
  ({ columns: cols, rows: rows.map(r => r.slice(0, cols.length)) });

test('excel: serial dates, Date cells, blank rows, and it feeds toSeries', () => {
  assert.equal(excelSerialToTimestamp(45292), '2024-01-01 00:00:00');
  assert.equal(excelSerialToTimestamp(45292.5), '2024-01-01 12:00:00');
  assert.equal(excelSerialToTimestamp(12), null);                      // not a date
  const tb = gridToTable([['time', 'p_el_kw', 'note'], [new Date(Date.UTC(2024, 0, 1, 1, 30)), 100.5, 'x'], [], [45292.125, '99,5', null]]);
  assert.deepEqual(tb.rows[0].slice(0, 2), ['2024-01-01 01:30:00', '100.5']);
  assert.equal(tb.rows.length, 2);
  assert.equal(tb.rows[1][0], '2024-01-01 03:00:00');
  const r = toSeries(tb, 0, { p_el_kw: 'p_el_kw' });
  assert.deepEqual(r.series.rows.map(x => x[1]), [100.5, 99.5]);
  assert.throws(() => gridToTable([['only header']]));
});

test('manual: generated timestamps, comma decimals, errors located not guessed', () => {
  const ts = generateTimestamps('2024-01-01 00:00', 3600, 3);
  assert.deepEqual(ts, ['2024-01-01 00:00:00', '2024-01-01 01:00:00', '2024-01-01 02:00:00']);
  assert.deepEqual(generateTimestamps('bad', 60, 3), []);
  assert.deepEqual(generateTimestamps('2024-01-01', 0, 3), []);
  const { series, errors } = manualToSeries(['timestamp', 'a', 'b'],
    [[ts[0], '1,5', ''], [ts[1], 'x', '2'], ['nope', '1', '1'], [ts[0], '3', '3'], ['', '', '']]);
  assert.deepEqual(series.rows, [[ts[0], 1.5, null], [ts[1], null, 2]]);
  assert.deepEqual(errors.map(e => `${e.row}:${e.col}:${e.reason}`), ['1:1:number', '2:0:timestamp', '3:0:duplicate-timestamp']);
});

test('clean: sorts, drops duplicate stamps (later wins), reports', () => {
  const { series, report } = cleanSeries(S([['2024-01-01 02:00:00', 3, 3], ['2024-01-01 01:00:00', 1, 1], ['2024-01-01 02:00:00', 9, 9]]));
  assert.deepEqual(series.rows.map(r => r[1]), [1, 9]);
  assert.deepEqual(report, { sorted: true, duplicatesDropped: 1 });
  assert.deepEqual(cleanSeries(S([['2024-01-01 01:00:00', 1, 1]])).report, { sorted: false, duplicatesDropped: 0 });
});

test('summarize: span, median step, irregular flag, per-column missing/min/max', () => {
  const hourly = Array.from({ length: 10 }, (_, i) => [`2024-01-01 ${String(i).padStart(2, '0')}:00:00`, i === 3 ? null : i, 5] as Array<string | number | null>);
  const s = summarize(S(hourly));
  assert.equal(s.rows, 10); assert.equal(s.start, '2024-01-01 00:00:00'); assert.equal(s.end, '2024-01-01 09:00:00');
  assert.equal(s.stepSeconds, 3600); assert.equal(s.irregular, false);
  assert.equal(s.columns[0].missing, 1); assert.equal(s.columns[0].min, 0); assert.equal(s.columns[0].max, 9);
  assert.equal(s.columns[1].missingPct, 0);
  const irr = summarize(S([['2024-01-01 00:00:00', 1, 1], ['2024-01-01 00:01:00', 1, 1], ['2024-01-01 05:00:00', 1, 1], ['2024-01-01 05:01:00', 1, 1], ['2024-01-02 05:01:00', 1, 1]]));
  assert.equal(irr.irregular, true);
  const e = summarize({ columns: ['timestamp', 'a'], rows: [] });
  assert.deepEqual([e.rows, e.start, e.stepSeconds, e.irregular], [0, null, null, false]);
});

test('filterRange: inclusive, date-only end covers the day, open bounds', () => {
  const s = S([['2024-01-01 00:00:00', 1], ['2024-01-02 23:00:00', 2], ['2024-01-03 00:00:00', 3]]);
  assert.deepEqual(filterRange(s, '2024-01-01', '2024-01-02').rows.map(r => r[1]), [1, 2]);
  assert.deepEqual(filterRange(s, '2024-01-02 23:00:00').rows.map(r => r[1]), [2, 3]);
  assert.equal(filterRange(s).rows.length, 3);
  assert.equal(filterRange(s, 'garbage', '').rows.length, 3);
});

test('merge: union of columns/rows, newer non-null wins, sorted', () => {
  const a = S([['2024-01-01 00:00:00', 1, 1], ['2024-01-01 01:00:00', 2, 2]]);
  const b = { columns: ['timestamp', 'b', 'c'], rows: [['2024-01-01 01:00:00', null, 7], ['2024-01-01 02:00:00', 5, 8]] as SeriesPayload['rows'] };
  const m = mergeSeries(a, b);
  assert.deepEqual(m.columns, ['timestamp', 'a', 'b', 'c']);
  assert.deepEqual(m.rows, [['2024-01-01 00:00:00', 1, 1, null], ['2024-01-01 01:00:00', 2, 2, 7], ['2024-01-01 02:00:00', null, 5, 8]]);
});

test('online config: default 1 s, editable, validated', () => {
  const c = defaultOnlineConfig();
  assert.equal(c.intervalMs, DEFAULT_INTERVAL_MS); assert.equal(DEFAULT_INTERVAL_MS, 1000);
  const cat = ['p_el_kw', 't_amb_c'];
  assert.ok(validateOnlineConfig(c, cat).length >= 2);                   // endpoint + no points
  const ok = { ...c, endpoint: 'opc.tcp://10.0.0.5:4840', intervalMs: 5000, points: [{ column: 'p_el_kw', address: 'ns=2;s=GT1.P' }] };
  assert.deepEqual(validateOnlineConfig(ok, cat), []);
  assert.ok(validateOnlineConfig({ ...ok, intervalMs: 10 }, cat).some(m => /interval/.test(m)));
  assert.ok(validateOnlineConfig({ ...ok, points: [...ok.points, { column: 'p_el_kw', address: 'x' }] }, cat).some(m => /twice/.test(m)));
  assert.ok(validateOnlineConfig({ ...ok, points: [{ column: 'zzz', address: 'x' }] }, cat).some(m => /not a variable/.test(m)));
  assert.ok(validateOnlineConfig({ ...ok, endpoint: 'http://x' }, cat).some(m => /opc\.tcp/.test(m)));
  const mq = { ...ok, protocol: 'mqtt' as const, endpoint: 'broker.local:1883', points: [{ column: 'p_el_kw', address: 'plant/gt1/p' }] };
  assert.deepEqual(validateOnlineConfig(mq, cat), []);
  assert.ok(validateOnlineConfig({ ...mq, endpoint: 'bad host' }, cat).length > 0);
});

test('LiveBuffer: bounded, counts drops, ignores stale/bad stamps, snapshot is a copy', () => {
  const b = new LiveBuffer(['p_el_kw', 't_amb_c'], 3);
  const smp = (i: number) => ({ timestamp: `2024-01-01 00:00:0${i}`, values: { p_el_kw: i, t_amb_c: i === 2 ? null : 10 } });
  for (let i = 0; i < 5; i++) assert.ok(b.push(smp(i)));
  assert.equal(b.length, 3); assert.equal(b.dropped, 2);
  assert.equal(b.push(smp(4)), false);                                      // repeated stamp
  assert.equal(b.push({ timestamp: 'bad', values: {} }), false);
  const s = b.toSeries();
  assert.deepEqual(s.columns, ['timestamp', 'p_el_kw', 't_amb_c']);
  assert.deepEqual(s.rows.map(r => r[1]), [2, 3, 4]); assert.equal(s.rows[0][2], null);
  s.rows[0][1] = 999; assert.equal(b.toSeries().rows[0][1], 2);
  b.clear(); assert.equal(b.length, 0);
});

import { restrictToCatalogue } from '../core/dataset';
test('restrictToCatalogue keeps time and known columns in order', () => {
  const r = restrictToCatalogue(S([['2024-01-01 00:00:00', 1, 2]]), ['b']);
  assert.deepEqual(r, { columns: ['timestamp', 'b'], rows: [['2024-01-01 00:00:00', 2]] });
});

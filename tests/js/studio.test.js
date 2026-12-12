const test = require('node:test'), assert = require('node:assert');
const Cr = require('../../powerplant/web/studio/core.js'), Sy = require('../../powerplant/web/studio/symbols.js'), T = require('../../powerplant/web/studio/templates.js'), I = require('../../powerplant/web/studio/i18n.js');
Cr.setRegistry(Sy.byKey);
test('equipment bank is large and ports lie inside symbols', () => {
  assert.ok(Sy.LIST.length >= 200);
  for (const d of Sy.LIST) for (const p of d.ports) assert.ok(p.x >= 0 && p.x <= d.w && p.y >= 0 && p.y <= d.h, d.k + '.' + p.id);
});
test('templates build, reference real ports and validate without errors/warnings', () => {
  for (const t of T.LIST) {
    const d = t.build(Cr, Sy);
    for (const p of d.pipes) for (const e of [p.a, p.b]) { const n = Cr.byId(d, e.n); assert.ok(n, t.id); assert.ok(Sy.byKey[n.k].ports.some(q => q.id === e.p), t.id + ' ' + n.k + '.' + e.p); }
    assert.deepEqual(Cr.validate(d, {}).filter(i => i.level !== 'info'), [], t.id);
    assert.ok(Cr.validateDoc(JSON.parse(JSON.stringify(d))).ok, t.id);
  }
});
test('i18n key parity', () => { assert.deepEqual(Object.keys(I.en).sort(), Object.keys(I.fa).sort()); });
test('wide CSV parsing', () => {
  const s = Cr.parseWide('time,a,b\n2024-01-01 00:00:00,1,2\n2024-01-01 00:01:00,3,4\n');
  assert.equal(s.n, 2); assert.deepEqual(s.names, ['a', 'b']);
});
test('API response is flattened to api.* tags (nested result sections included)', () => {
  const s = Cr.seriesFromApi({ ok: true, summary: { hr: 10500 }, gap: { total: 5 }, result: { x: { y: 2 } }, report: { n_rows: 9 } });
  assert.ok(s.names.includes('api.hr') && s.names.includes('api.gap.total') && s.names.includes('api.result.x.y'));
  assert.ok(!s.names.some(n => n.includes('n_rows')));
});

/* PFD Studio core: pure logic (no DOM). Works in the browser (global Core) and in node (require). */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Core = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const FORMAT = 'ppee.pfd', VERSION = 1;

  // ---- media (line classes of a real PFD): colour, label, dash; mass streams take part in balances
  const MEDIA = {
    air:           { fa: 'هوا', en: 'Air', color: '#3b82c4', mass: true },
    fuel_gas:      { fa: 'گاز سوخت', en: 'Fuel gas', color: '#d9822b', mass: true },
    flue_gas:      { fa: 'گاز دودکش', en: 'Flue gas', color: '#7c7c85', mass: true },
    steam_hp:      { fa: 'بخار فشار قوی', en: 'HP steam', color: '#c0392b', mass: true },
    steam_mp:      { fa: 'بخار فشار متوسط', en: 'MP steam', color: '#d35a4a', mass: true },
    steam_lp:      { fa: 'بخار فشار ضعیف', en: 'LP steam', color: '#e48a7f', mass: true },
    condensate:    { fa: 'میعانات', en: 'Condensate', color: '#2a9d8f', mass: true },
    feedwater:     { fa: 'آب تغذیه', en: 'Feedwater', color: '#1d6fa5', mass: true },
    cooling_water: { fa: 'آب خنک‌کننده', en: 'Cooling water', color: '#1fa3c4', mass: true },
    raw_water:     { fa: 'آب خام', en: 'Raw water', color: '#6a8f3c', mass: true },
    demin_water:   { fa: 'آب بدون املاح', en: 'Demin water', color: '#4a7fd6', mass: true },
    waste_water:   { fa: 'پساب', en: 'Waste water', color: '#8a5a2b', mass: true },
    sludge:        { fa: 'لجن', en: 'Sludge', color: '#5b4636', mass: true },
    oil:           { fa: 'روغن', en: 'Oil', color: '#b08900', mass: true },
    chemical:      { fa: 'مواد شیمیایی', en: 'Chemical', color: '#9b59b6', mass: true },
    compressed_air:{ fa: 'هوای فشرده', en: 'Compressed air', color: '#5aa9e6', mass: true },
    hydrogen:      { fa: 'هیدروژن', en: 'Hydrogen', color: '#e0559c', mass: true },
    electric:      { fa: 'برق', en: 'Electric', color: '#e6b800', mass: false },
    signal:        { fa: 'سیگنال', en: 'Signal', color: '#8e8e93', mass: false, dash: '2 3' },
    shaft:         { fa: 'محور', en: 'Shaft', color: '#444b57', mass: false, wide: 3 },
  };
  const ANY = '*';

  const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
  const DIRKEY = (dx, dy) => (dx > 0.5 ? 'E' : dx < -0.5 ? 'W' : dy > 0.5 ? 'S' : 'N');
  let REG = {};
  function setRegistry(r) { REG = r || {}; }
  const def = n => REG[n.k] || null;

  // ---- node geometry (x,y = top-left of the unrotated box; rotation/flip about the centre)
  function size(n) { const d = def(n) || { w: 60, h: 40 }; return [n.w || d.w, n.h || d.h]; }
  function xf(n, lx, ly) {
    const [w, h] = size(n); let dx = lx - w / 2, dy = ly - h / 2;
    if (n.flip) dx = -dx;
    const r = ((n.rot || 0) % 360 + 360) % 360;
    if (r === 90) [dx, dy] = [-dy, dx]; else if (r === 180) [dx, dy] = [-dx, -dy]; else if (r === 270) [dx, dy] = [dy, -dx];
    return [n.x + w / 2 + dx, n.y + h / 2 + dy];
  }
  function xdir(n, dir) {
    let [dx, dy] = DIRS[dir]; if (n.flip) dx = -dx;
    const r = ((n.rot || 0) % 360 + 360) % 360;
    if (r === 90) [dx, dy] = [-dy, dx]; else if (r === 180) [dx, dy] = [-dx, -dy]; else if (r === 270) [dx, dy] = [dy, -dx];
    return [dx, dy];
  }
  function portDef(n, pid) { const d = def(n); return d && d.ports ? d.ports.find(p => p.id === pid) || null : null; }
  /** world position + outward unit vector of a port */
  function portWorld(n, pid) {
    const d = def(n), p = portDef(n, pid); if (!d || !p) return null;
    const [w, h] = size(n);
    const [x, y] = xf(n, p.x * w / d.w, p.y * h / d.h);
    const [dx, dy] = xdir(n, p.dir);
    return { x, y, dx, dy };
  }
  function bbox(n) {
    const [w, h] = size(n), r = ((n.rot || 0) % 360 + 360) % 360, cx = n.x + w / 2, cy = n.y + h / 2;
    const [bw, bh] = r === 90 || r === 270 ? [h, w] : [w, h];
    return { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
  }
  function docBBox(doc, pad = 0) {
    const bs = doc.nodes.map(bbox); if (!bs.length) return { x: 0, y: 0, w: 800, h: 500 };
    const x0 = Math.min(...bs.map(b => b.x)) - pad, y0 = Math.min(...bs.map(b => b.y)) - pad;
    const x1 = Math.max(...bs.map(b => b.x + b.w)) + pad, y1 = Math.max(...bs.map(b => b.y + b.h)) + pad;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  // ---- document
  function newDoc(name) {
    return { format: FORMAT, version: VERSION, name: name || 'PFD', sheet: { w: 2400, h: 1600, grid: 20, snap: true },
      title: { project: '', drawing: '', rev: 'A', date: '', by: '', plant: '' }, nodes: [], pipes: [], seq: 1 };
  }
  function uid(doc, pre) { return pre + (doc.seq++); }
  function byId(doc, id) { return doc.nodes.find(n => n.id === id) || null; }
  function pipeById(doc, id) { return doc.pipes.find(p => p.id === id) || null; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function nextTag(doc, k) {
    const d = REG[k]; const pre = d && d.tag; if (!pre) return '';
    let max = 100; const re = new RegExp('^' + pre.replace(/[^A-Za-z0-9]/g, '') + '-?(\\d+)$');
    for (const n of doc.nodes) { const m = re.exec((n.tag || '').replace(/[^A-Za-z0-9-]/g, '')); if (m && n.k && REG[n.k] && REG[n.k].tag === pre) max = Math.max(max, +m[1]); }
    return pre + '-' + (max + 1);
  }
  function addNode(doc, k, x, y, o) {
    const d = REG[k]; if (!d) throw new Error('unknown symbol ' + k);
    const n = Object.assign({ id: uid(doc, 'n'), k, x, y, rot: 0, flip: false, tag: nextTag(doc, k), name: '', props: {}, bind: [] }, o || {});
    doc.nodes.push(n); return n;
  }
  function addPipe(doc, a, b, medium, o) {
    const p = Object.assign({ id: uid(doc, 'p'), a, b, medium: medium || 'air', pts: [], label: '', props: {}, bind: [] }, o || {});
    doc.pipes.push(p); return p;
  }
  function removeNode(doc, id) {
    doc.nodes = doc.nodes.filter(n => n.id !== id);
    doc.pipes = doc.pipes.filter(p => p.a.n !== id && p.b.n !== id);
    for (const n of doc.nodes) if (n.host && n.host.id === id) n.host = null;
  }
  function removePipe(doc, id) { doc.pipes = doc.pipes.filter(p => p.id !== id); for (const n of doc.nodes) if (n.host && n.host.id === id) n.host = null; }

  // ---- orthogonal routing
  const STUB = 20;
  function orth(S, dS, E, dE) {
    const hS = Math.abs(dS[0]) > 0.5, hE = Math.abs(dE[0]) > 0.5;
    if (hS && hE) { const mx = (S[0] + E[0]) / 2; return [[mx, S[1]], [mx, E[1]]]; }
    if (!hS && !hE) { const my = (S[1] + E[1]) / 2; return [[S[0], my], [E[0], my]]; }
    if (hS && !hE) return [[E[0], S[1]]];
    return [[S[0], E[1]]];
  }
  function simplify(pts) {
    const out = [];
    for (const p of pts) { const l = out[out.length - 1]; if (l && Math.abs(l[0] - p[0]) < 0.01 && Math.abs(l[1] - p[1]) < 0.01) continue; out.push(p); }
    for (let i = out.length - 2; i > 0; i--) {
      const a = out[i - 1], b = out[i], c = out[i + 1];
      if ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - c[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - c[1]) < 0.01)) out.splice(i, 1);
    }
    return out;
  }
  /** polyline of a pipe: port -> stub -> (waypoints) -> stub -> port. Returns null when an end is missing. */
  function route(doc, pipe) {
    const na = byId(doc, pipe.a.n), nb = byId(doc, pipe.b.n); if (!na || !nb) return null;
    const A = portWorld(na, pipe.a.p), B = portWorld(nb, pipe.b.p); if (!A || !B) return null;
    const a1 = [A.x + A.dx * STUB, A.y + A.dy * STUB], b1 = [B.x + B.dx * STUB, B.y + B.dy * STUB];
    const mids = (pipe.pts || []).map(p => [p[0], p[1]]);
    const chain = [a1, ...mids, b1], pts = [[A.x, A.y], a1];
    let dir = [A.dx, A.dy];
    for (let i = 0; i < chain.length - 1; i++) {
      const S = chain[i], E = chain[i + 1], last = i === chain.length - 2;
      const dE = last ? [-B.dx, -B.dy] : null;
      let via;
      if (last) via = orth(S, dir, E, dE);
      else { const h = Math.abs(dir[0]) > 0.5; via = h ? [[E[0], S[1]]] : [[S[0], E[1]]]; }
      for (const v of via) pts.push(v);
      pts.push(E);
      const q = pts[pts.length - 1], r = pts[pts.length - 2]; dir = [Math.sign(q[0] - r[0]), Math.sign(q[1] - r[1])]; if (!dir[0] && !dir[1]) dir = [A.dx, A.dy];
    }
    pts.push([B.x, B.y]);
    return simplify(pts);
  }
  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    const x = a[0] + t * dx, y = a[1] + t * dy; return { d: Math.hypot(p[0] - x, p[1] - y), x, y, t };
  }
  /** nearest point on a polyline: {d,x,y,seg,t} */
  function nearest(pts, p) {
    let best = { d: Infinity, x: 0, y: 0, seg: 0, t: 0 };
    for (let i = 0; i < pts.length - 1; i++) { const r = segDist(p, pts[i], pts[i + 1]); if (r.d < best.d) best = { d: r.d, x: r.x, y: r.y, seg: i, t: r.t }; }
    return best;
  }
  function polyLength(pts) { let L = 0; for (let i = 0; i < pts.length - 1; i++) L += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); return L; }
  function pointAt(pts, f) {
    const L = polyLength(pts); let want = L * f;
    for (let i = 0; i < pts.length - 1; i++) {
      const s = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      if (want <= s || i === pts.length - 2) { const t = s ? want / s : 0; return { x: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, y: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, seg: i }; }
      want -= s;
    }
    return { x: pts[0][0], y: pts[0][1], seg: 0 };
  }
  const snapV = (v, g) => (g > 0 ? Math.round(v / g) * g : v);

  /** Put an in-line item (valve, meter run...) onto a pipe: splits the pipe into two, oriented along the segment under (x,y). */
  function insertInline(doc, pipeId, nodeId, x, y) {
    const pipe = pipeById(doc, pipeId), n = byId(doc, nodeId); if (!pipe || !n) return false;
    const d = def(n); if (!d || !d.inline) return false;
    const pts = route(doc, pipe); if (!pts) return false;
    const h = nearest(pts, [x, y]), a = pts[h.seg], b = pts[h.seg + 1];
    const horiz = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
    const fwd = horiz ? b[0] >= a[0] : b[1] >= a[1];
    n.rot = horiz ? (fwd ? 0 : 180) : (fwd ? 90 : 270); n.flip = false;
    const [w, hh] = size(n); n.x = h.x - w / 2; n.y = h.y - hh / 2;
    const inP = d.ports.find(p => p.id === (d.inlet || 'in')) || d.ports[0], outP = d.ports.find(p => p.id === (d.outlet || 'out')) || d.ports[1];
    const oldB = pipe.b, oldPts = pipe.pts || [];
    const before = [], after = [];
    // keep user waypoints on the side of the split they belong to
    const idxInPts = oldPts.map(p => nearest(pts, p).seg);
    oldPts.forEach((p, i) => (idxInPts[i] < h.seg ? before : after).push(p));
    pipe.b = { n: n.id, p: inP.id }; pipe.pts = before;
    const p2 = addPipe(doc, { n: n.id, p: outP.id }, oldB, pipe.medium, { label: '', props: clone(pipe.props || {}), pts: after });
    return p2;
  }

  // ---- compatibility and validation
  const portAccepts = (p, medium) => !p || !p.media || p.media === ANY || p.media.includes(ANY) || p.media.includes(medium);
  function portUsage(doc) {
    const u = {};
    for (const p of doc.pipes) for (const e of [p.a, p.b]) { const k = e.n + ':' + e.p; (u[k] = u[k] || []).push(p.id); }
    return u;
  }
  const num = v => (v === '' || v === null || v === undefined ? NaN : Number(v));

  /** Mass balance for nodes whose def.bal is 'all' (all mass streams together) or 'medium' (each medium separately).
   * Only checked when every mass pipe of the node has a numeric flow (kg/s). tol = relative tolerance. */
  function balance(doc, tol) {
    tol = tol === undefined ? 0.02 : tol; const out = [];
    for (const n of doc.nodes) {
      const d = def(n); if (!d || !d.bal) continue;
      const rows = {};
      let complete = true, anyIn = false, anyOut = false;
      for (const p of doc.pipes) {
        const isIn = p.b.n === n.id, isOut = p.a.n === n.id; if (!isIn && !isOut) continue;
        const m = MEDIA[p.medium]; if (!m || !m.mass) continue;
        const f = num((p.props || {}).flow); if (!isFinite(f)) { complete = false; continue; }
        const key = d.bal === 'medium' ? p.medium : 'all';
        const r = rows[key] = rows[key] || { in: 0, out: 0 };
        if (isIn) { r.in += f; anyIn = true; } if (isOut) { r.out += f; anyOut = true; }
      }
      if (!complete || !anyIn || !anyOut) continue;
      for (const [k, r] of Object.entries(rows)) {
        if (!(r.in > 0 || r.out > 0)) continue;
        const diff = r.in - r.out, rel = Math.abs(diff) / Math.max(r.in, r.out, 1e-9);
        out.push({ node: n.id, medium: k, in: r.in, out: r.out, diff, rel, ok: rel <= tol });
      }
    }
    return out;
  }

  function validate(doc, ctx) {
    ctx = ctx || {}; const L = [];
    const add = (level, code, msg, ref) => L.push({ level, code, msg, ref: ref || null });
    const tags = {};
    for (const n of doc.nodes) {
      const d = def(n);
      if (!d) { add('error', 'unknown-symbol', 'Unknown symbol ' + n.k, n.id); continue; }
      if (d.cat === 'annot') continue;
      if (!n.tag && d.tag) add('warn', 'no-tag', 'Equipment without a tag', n.id);
      if (n.tag) { (tags[n.tag] = tags[n.tag] || []).push(n.id); }
      if (d.cat === 'inst' && !n.host && !(d.free)) add('warn', 'inst-unattached', 'Instrument ' + (n.tag || n.id) + ' is not attached to a line or equipment', n.id);
    }
    for (const [t, ids] of Object.entries(tags)) if (ids.length > 1) add('error', 'dup-tag', 'Duplicate tag ' + t, ids[0]);
    const usage = portUsage(doc);
    const seen = new Set();
    for (const p of doc.pipes) {
      const na = byId(doc, p.a.n), nb = byId(doc, p.b.n);
      if (!na || !nb) { add('error', 'pipe-dangling', 'Line with a missing end', p.id); continue; }
      const pa = portDef(na, p.a.p), pb = portDef(nb, p.b.p);
      if (!pa || !pb) { add('error', 'pipe-port', 'Line refers to a port that does not exist', p.id); continue; }
      const key = [p.a.n + ':' + p.a.p, p.b.n + ':' + p.b.p].sort().join('|');
      if (seen.has(key)) add('warn', 'pipe-dup', 'Two lines connect the same ports', p.id); seen.add(key);
      if (!MEDIA[p.medium]) add('error', 'pipe-medium', 'Unknown medium ' + p.medium, p.id);
      else {
        if (!portAccepts(pa, p.medium)) add('warn', 'medium-mismatch', MEDIA[p.medium].en + ' line on ' + (na.tag || na.k) + '.' + pa.id + ' which expects ' + pa.media.join('/'), p.id);
        if (!portAccepts(pb, p.medium)) add('warn', 'medium-mismatch', MEDIA[p.medium].en + ' line on ' + (nb.tag || nb.k) + '.' + pb.id + ' which expects ' + pb.media.join('/'), p.id);
      }
      for (const [e, port] of [[p.a, pa], [p.b, pb]]) if (port.single && usage[e.n + ':' + e.p].length > 1) add('warn', 'port-multi', 'Port ' + e.p + ' of ' + ((byId(doc, e.n) || {}).tag || e.n) + ' takes one line only', p.id);
    }
    for (const n of doc.nodes) {
      const d = def(n); if (!d || !d.ports || d.cat === 'annot' || d.cat === 'inst') continue;
      for (const pt of d.ports) if (pt.req && !usage[n.id + ':' + pt.id]) add('warn', 'port-open', (n.tag || d.en) + ': required connection "' + (pt.label || pt.id) + '" is open', n.id);
    }
    for (const b of balance(doc)) if (!b.ok) { const n = byId(doc, b.node); add('warn', 'balance', 'Mass balance of ' + (n.tag || n.k) + (b.medium === 'all' ? '' : ' (' + b.medium + ')') + ': in ' + b.in.toFixed(2) + ' vs out ' + b.out.toFixed(2) + ' kg/s (' + (100 * b.rel).toFixed(1) + ' %)', b.node); }
    if (ctx.series) {
      const names = new Set(ctx.series.names);
      for (const e of doc.nodes.concat(doc.pipes)) for (const b of e.bind || []) if (b.tag && !names.has(b.tag) && !isFinite(num(b.value))) add('info', 'tag-missing', 'Tag "' + b.tag + '" is not in the loaded data', e.id);
    }
    return L;
  }

  /** stream table rows: lines that carry a stream number, ordered by it */
  function streamTable(doc) {
    return doc.pipes.filter(p => p.strm !== undefined && p.strm !== '' && p.strm !== null).map(p => {
      const a = byId(doc, p.a.n), b = byId(doc, p.b.n), q = p.props || {};
      return { id: p.id, no: p.strm, medium: p.medium, from: a ? a.tag || a.k : '', to: b ? b.tag || b.k : '', t: q.t, p: q.p, flow: q.flow, h: q.h, comp: q.comp || '' };
    }).sort((x, y) => (Number(x.no) - Number(y.no)) || String(x.no).localeCompare(String(y.no)));
  }

  // ---- time series
  const TS = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:Z)?$/;
  function parseTime(s) {
    s = String(s).trim(); const m = TS.exec(s);
    if (m) { const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)); return isFinite(t) ? t : NaN; }
    if (/^\d+(\.\d+)?$/.test(s)) { const v = +s; return v > 1e12 ? v : v > 1e9 ? v * 1000 : NaN; }
    return NaN;
  }
  const fmtTime = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  /** wide CSV: first column time, other columns = tags. Returns {names,times,cols,n,skipped} or throws. */
  function parseWide(text) {
    const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '' && !l.startsWith('#'));
    if (lines.length < 2) throw new Error('need a header and at least one row');
    const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
    const split = l => l.split(sep).map(c => c.trim());
    const head = split(lines[0]), names = head.slice(1);
    if (!names.length) throw new Error('no data columns');
    if (new Set(names).size !== names.length) throw new Error('duplicate column names');
    const rows = []; let skipped = 0;
    for (let i = 1; i < lines.length; i++) {
      const c = split(lines[i]); const t = parseTime(c[0]); if (!isFinite(t)) { skipped++; continue; }
      rows.push([t, names.map((_, k) => { const x = parseFloat((c[k + 1] || '').replace(',', '.')); return isFinite(x) ? x : NaN; })]);
    }
    if (!rows.length) throw new Error('no row has a readable time');
    rows.sort((a, b) => a[0] - b[0]);
    const times = rows.map(r => r[0]), cols = {};
    names.forEach((nm, k) => { const a = new Float64Array(rows.length); rows.forEach((r, i) => (a[i] = r[1][k])); cols[nm] = a; });
    return { names, times, cols, n: rows.length, skipped };
  }
  function seriesValue(s, tag, i) { if (!s || !s.cols[tag]) return NaN; const a = s.cols[tag]; return a[Math.max(0, Math.min(a.length - 1, i))]; }
  function seriesStats(s, tag) {
    const a = s && s.cols[tag]; if (!a) return null; let mn = Infinity, mx = -Infinity, sum = 0, k = 0;
    for (const v of a) if (isFinite(v)) { if (v < mn) mn = v; if (v > mx) mx = v; sum += v; k++; }
    return k ? { min: mn, max: mx, mean: sum / k, n: k, missing: a.length - k } : { min: NaN, max: NaN, mean: NaN, n: 0, missing: a.length };
  }
  /** alarm status of a value against optional ll/l/h/hh of a binding */
  function statusOf(v, b) {
    if (!isFinite(v)) return 'stale';
    const g = k => (b && isFinite(num(b[k])) ? num(b[k]) : null);
    const hh = g('hh'), h = g('h'), l = g('l'), ll = g('ll');
    if ((hh !== null && v >= hh) || (ll !== null && v <= ll)) return 'crit';
    if ((h !== null && v >= h) || (l !== null && v <= l)) return 'warn';
    return 'ok';
  }
  /** current value of a binding: tag from the series at index i, else the manual value */
  function bindValue(b, s, i) {
    if (b.tag && s && s.cols[b.tag]) return seriesValue(s, b.tag, i);
    const v = num(b.value); return v;
  }
  /** simulated data for every bound tag (nominal +- a few % with a daily swing and noise); deterministic */
  function demoSeries(doc, n, stepMs, start) {
    n = n || 288; stepMs = stepMs || 300000; start = start || Date.UTC(2024, 5, 1);
    const names = [], cols = {}; let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (const e of doc.nodes.concat(doc.pipes)) for (const b of e.bind || []) {
      if (!b.tag || cols[b.tag]) continue;
      const nom = isFinite(num(b.nominal)) ? num(b.nominal) : isFinite(num(b.value)) ? num(b.value) : 100;
      const a = new Float64Array(n), amp = Math.abs(nom) * 0.04 || 1, ph = rnd() * 6.28;
      for (let i = 0; i < n; i++) a[i] = nom + amp * Math.sin(2 * Math.PI * i / n + ph) + amp * 0.25 * (rnd() - 0.5);
      cols[b.tag] = a; names.push(b.tag);
    }
    const times = Array.from({ length: n }, (_, i) => start + i * stepMs);
    return { names, times, cols, n, skipped: 0 };
  }
  /** numeric leaves of an API response (summary/gap/uncertainty/table rows) as one-sample tags "api.<path>" */
  function seriesFromApi(resp) {
    const names = [], cols = {};
    const put = (k, v) => { if (typeof v === 'number' && isFinite(v) && !cols[k]) { cols[k] = Float64Array.of(v); names.push(k); } };
    for (const sec of ['summary', 'gap', 'uncertainty']) if (resp && resp[sec]) for (const [k, v] of Object.entries(resp[sec])) put('api.' + (sec === 'summary' ? '' : sec + '.') + k, v);
    if (resp && Array.isArray(resp.table)) resp.table.forEach(r => { const key = r.species || r.code || r.period || ''; for (const [k, v] of Object.entries(r)) put('api.' + (key ? key + '.' : '') + k, v); });
    const walk = (o, pre, depth) => { if (!o || typeof o !== 'object' || depth > 3) return; for (const [k, v] of Object.entries(o)) { if (typeof v === 'number') put(pre + k, v); else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, pre + k + '.', depth + 1); } };
    if (resp) for (const [k, v] of Object.entries(resp)) if (!['summary', 'gap', 'uncertainty', 'table', 'report'].includes(k)) walk({ [k]: v }, 'api.', 0);
    if (resp && typeof resp.co2_intensity_kg_mwh === 'number') put('api.co2_intensity_kg_mwh', resp.co2_intensity_kg_mwh);
    return { names, times: [Date.now()], cols, n: 1, skipped: 0 };
  }

  // ---- layout helpers (operate on node arrays)
  function align(nodes, how) {
    const bs = nodes.map(n => [n, bbox(n)]); if (bs.length < 2) return;
    const L = Math.min(...bs.map(([, b]) => b.x)), R = Math.max(...bs.map(([, b]) => b.x + b.w)), T = Math.min(...bs.map(([, b]) => b.y)), B = Math.max(...bs.map(([, b]) => b.y + b.h));
    for (const [n, b] of bs) {
      if (how === 'left') n.x += L - b.x; else if (how === 'right') n.x += R - (b.x + b.w); else if (how === 'hcenter') n.x += (L + R) / 2 - (b.x + b.w / 2);
      else if (how === 'top') n.y += T - b.y; else if (how === 'bottom') n.y += B - (b.y + b.h); else if (how === 'vcenter') n.y += (T + B) / 2 - (b.y + b.h / 2);
    }
  }
  function distribute(nodes, axis) {
    if (nodes.length < 3) return; const k = axis === 'h' ? 'x' : 'y', s = axis === 'h' ? 'w' : 'h';
    const bs = nodes.map(n => [n, bbox(n)]).sort((a, b) => a[1][k] - b[1][k]);
    const first = bs[0][1], last = bs[bs.length - 1][1], total = last[k] + last[s] - first[k];
    const gap = (total - bs.reduce((a, [, b]) => a + b[s], 0)) / (bs.length - 1); let cur = first[k] + first[s] + gap;
    for (let i = 1; i < bs.length - 1; i++) { const [n, b] = bs[i]; n[k] += cur - b[k]; cur += b[s] + gap; }
  }

  function validateDoc(raw) {
    const e = [];
    if (!raw || typeof raw !== 'object') return { ok: false, errors: ['not an object'] };
    if (raw.format !== FORMAT) e.push("format must be '" + FORMAT + "'");
    if (typeof raw.version !== 'number') e.push('version missing'); else if (raw.version > VERSION) e.push('file version ' + raw.version + ' is newer than this editor (' + VERSION + ')');
    if (!Array.isArray(raw.nodes) || !Array.isArray(raw.pipes)) e.push('nodes and pipes must be lists');
    const ids = new Set();
    (raw.nodes || []).forEach((n, i) => { if (!n || typeof n.id !== 'string' || typeof n.k !== 'string' || !isFinite(n.x) || !isFinite(n.y)) e.push('nodes[' + i + '] needs id, k, x, y'); else if (ids.has(n.id)) e.push('duplicate node id ' + n.id); else ids.add(n.id); });
    (raw.pipes || []).forEach((p, i) => { if (!p || typeof p.id !== 'string' || !p.a || !p.b) e.push('pipes[' + i + '] needs id, a, b'); else if (!ids.has(p.a.n) || !ids.has(p.b.n)) e.push('pipes[' + i + '] refers to a node that does not exist'); });
    if (e.length) return { ok: false, errors: e };
    const d = Object.assign(newDoc(raw.name), raw); d.sheet = Object.assign(newDoc().sheet, raw.sheet || {}); d.title = Object.assign(newDoc().title, raw.title || {});
    let mx = 0; for (const x of d.nodes.concat(d.pipes)) { const m = /(\d+)$/.exec(x.id); if (m) mx = Math.max(mx, +m[1]); } d.seq = Math.max(d.seq || 1, mx + 1);
    for (const n of d.nodes) { n.props = n.props || {}; n.bind = n.bind || []; n.rot = n.rot || 0; }
    for (const p of d.pipes) { p.props = p.props || {}; p.bind = p.bind || []; p.pts = p.pts || []; }
    return { ok: true, doc: d };
  }

  return { FORMAT, VERSION, MEDIA, ANY, DIRS, DIRKEY, STUB, setRegistry, size, xf, xdir, portDef, portWorld, bbox, docBBox, newDoc, uid, byId, pipeById, clone, nextTag, addNode, addPipe, removeNode, removePipe,
    route, nearest, segDist, polyLength, pointAt, snapV, insertInline, portAccepts, portUsage, balance, validate, streamTable, parseTime, fmtTime, parseWide, seriesValue, seriesStats, statusOf, bindValue,
    demoSeries, seriesFromApi, align, distribute, validateDoc, num };
});

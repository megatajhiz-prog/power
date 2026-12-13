/* PFD Studio editor (browser). Depends on Core, Symbols, I18n, Templates. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const Cr = Core, Sy = Symbols;
  Cr.setRegistry(Sy.byKey);
  const MEDIA = Cr.MEDIA;
  const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } } };
  let LANG = LS.get('ppee.studio.lang', 'fa');
  const t = k => (I18n[LANG] && I18n[LANG][k]) || I18n.en[k] || k;
  const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = Cr.num, fmt = v => (!isFinite(v) ? '–' : Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2));
  const symName = d => (LANG === 'fa' ? d.fa : d.en);
  const symOf = n => Sy.byKey[n.k];

  const S = { doc: Cr.newDoc('PFD'), selN: new Set(), selP: null, tool: 'select', arm: null, medium: 'air', view: { x: 40, y: 40, k: 1 }, series: null, idx: 0, playing: false, speed: 4, timer: null,
    hist: [], hp: -1, clip: null, show: { grid: true, mini: true, flow: true }, hover: null, tab: 'props', drag: null, ghost: null, issues: [], cursor: [0, 0], q: '', geo: {} };

  const DRAWCSS = `.sy *{fill:var(--sf);stroke:var(--ink);stroke-width:1.4;stroke-linejoin:round;stroke-linecap:round}.sy .a{fill:var(--acc)}.sy .k{fill:var(--ink)}.sy .n{fill:none}.sy .n.a{stroke:var(--acc);stroke-width:1.7}
.sy .d{stroke-dasharray:4 3}.sy .th{stroke-width:2.8}.sy text.t{fill:var(--ink);stroke:none;font-family:var(--mono);font-weight:700}
.nd.st-warn .sy *:not(text){stroke:var(--warn)}.nd.st-crit .sy *:not(text){stroke:var(--crit)}
.tg{font:600 11px var(--mono);fill:var(--ink)}.nm{font:10px var(--font);fill:var(--ink2)}.vl{font:600 10.5px var(--mono)}.vl.ok{fill:var(--ok)}.vl.warn{fill:var(--warn)}.vl.crit{fill:var(--crit)}.vl.stale{fill:var(--stale)}.vl.man{fill:var(--ink)}
.pp{fill:none;stroke-linejoin:round;stroke-linecap:butt}.pp.idle{opacity:.35}.flowanim{stroke-dasharray:9 6;animation:fl 1.1s linear infinite}@keyframes fl{to{stroke-dashoffset:-15}}
.hit{fill:none;stroke:transparent;stroke-width:14;cursor:pointer}.selbox{fill:none;stroke:var(--sel);stroke-width:1.2;stroke-dasharray:5 3;pointer-events:none}.hdl{fill:var(--panel);stroke:var(--sel);stroke-width:1.4}
.port{fill:var(--panel);stroke:var(--sel);stroke-width:1.6;cursor:crosshair}.port.bad{stroke:var(--stale);opacity:.4}.port.hot{fill:var(--sel)}
.hostln{stroke:var(--ink2);stroke-width:.9;stroke-dasharray:2 2;fill:none}.band{fill:color-mix(in srgb,var(--sel) 12%,transparent);stroke:var(--sel);stroke-width:1}
.zone{fill:none;stroke:var(--ink2);stroke-width:1.2;stroke-dasharray:10 5}.zt{font:600 12px var(--font);fill:var(--ink2)}.note{fill:#fff6c9;stroke:#c9b24a}.nt{font:12px var(--font);fill:#3b3300}
.txt{font:13px var(--font);fill:var(--ink)}.tbl{font:11px var(--mono);fill:var(--ink)}.tbh{font:700 11px var(--mono);fill:var(--ink)}`;

  // ------------------------------------------------------------------ history / persistence
  const snap = () => JSON.stringify(S.doc);
  function commit() {
    const s = snap(); if (S.hist[S.hp] === s) return;
    S.hist = S.hist.slice(0, S.hp + 1); S.hist.push(s); if (S.hist.length > 120) S.hist.shift(); S.hp = S.hist.length - 1;
    LS.set('ppee.studio.doc', s); updUndo(); revalidate();
  }
  let ct = null; const commitSoon = () => { clearTimeout(ct); ct = setTimeout(commit, 400); };
  function updUndo() { const u = $('b_undo'), r = $('b_redo'); if (u) u.disabled = S.hp <= 0; if (r) r.disabled = S.hp >= S.hist.length - 1; }
  function restore(i) {
    if (i < 0 || i >= S.hist.length) return; S.hp = i; S.doc = JSON.parse(S.hist[i]);
    S.selN = new Set([...S.selN].filter(id => Cr.byId(S.doc, id))); if (S.selP && !Cr.pipeById(S.doc, S.selP)) S.selP = null; LS.set('ppee.studio.doc', S.hist[i]); updUndo(); revalidate(); draw(); panel();
  }
  function setDoc(doc, keepView) { S.doc = doc; S.selN.clear(); S.selP = null; S.hist = []; S.hp = -1; commit(); if (!keepView) fit(); draw(true); panel(); }
  function loadSaved() {
    const raw = LS.get('ppee.studio.doc', ''); if (!raw) return false;
    try { const v = Cr.validateDoc(JSON.parse(raw)); if (v.ok) { setDoc(v.doc); return true; } } catch (e) { /* ignore corrupt autosave */ } return false;
  }
  function revalidate() { S.issues = Cr.validate(S.doc, { series: S.series }); }

  // ------------------------------------------------------------------ view math
  const cv = $('cv');
  const rectOf = () => cv.getBoundingClientRect();
  function toWorld(e) { const r = rectOf(); return [(e.clientX - r.left - S.view.x) / S.view.k, (e.clientY - r.top - S.view.y) / S.view.k]; }
  function zoomAt(sx, sy, f) {
    const k0 = S.view.k, k1 = Math.max(0.08, Math.min(6, k0 * f)); if (k1 === k0) return;
    S.view.x = sx - (sx - S.view.x) * (k1 / k0); S.view.y = sy - (sy - S.view.y) * (k1 / k0); S.view.k = k1; draw(true);
  }
  function fit(whole) {
    const r = rectOf(), W = r.width || 800, H = r.height || 500;
    const b = whole || !S.doc.nodes.length ? { x: 0, y: 0, w: S.doc.sheet.w, h: S.doc.sheet.h } : Cr.docBBox(S.doc, 60);
    const k = Math.max(0.08, Math.min(2, Math.min(W / b.w, H / b.h) * 0.96));
    S.view = { k, x: (W - b.w * k) / 2 - b.x * k, y: (H - b.h * k) / 2 - b.y * k };
  }

  // ------------------------------------------------------------------ data helpers
  const curVal = b => Cr.bindValue(b, S.series, S.idx);
  const isManual = b => isFinite(num(b.value)) && !(b.tag && S.series && S.series.cols[b.tag]);
  function nodeStatus(e) {
    let worst = 'ok', any = false; const rank = { ok: 0, stale: 0, warn: 1, crit: 2 };
    for (const b of e.bind || []) { const v = curVal(b); if (!isFinite(v)) continue; any = true; const s = Cr.statusOf(v, b); if (rank[s] > rank[worst]) worst = s; }
    return any ? worst : 'none';
  }
  const bindText = b => (b.label || b.tag || '') + ' ' + fmt(curVal(b)) + (b.unit ? ' ' + b.unit : '');

  // ------------------------------------------------------------------ drawing
  function symThumb(d) { return `<svg viewBox="-4 -4 ${d.w + 8} ${d.h + 8}" aria-hidden="true"><style>${DRAWCSS}</style><g class="sy">${d.svg}</g></svg>`; }
  function nodeSvg(n) {
    const d = symOf(n); if (!d) return '';
    const [w, h] = Cr.size(n); const cx = n.x + w / 2, cy = n.y + h / 2;
    if (d.special) return specialSvg(n, d, w, h);
    return `<g transform="translate(${cx} ${cy}) rotate(${n.rot || 0}) scale(${n.flip ? -1 : 1} 1) translate(${-w / 2} ${-h / 2}) scale(${w / d.w} ${h / d.h})" class="sy">${d.svg}</g>`;
  }
  function wrap(text, x, y, w, cls, lh) {
    const words = String(text).split(/\s+/), lines = []; let cur = ''; const per = Math.max(8, Math.floor(w / 6.4));
    for (const wd of words) { if ((cur + ' ' + wd).trim().length > per) { lines.push(cur); cur = wd; } else cur = (cur + ' ' + wd).trim(); } lines.push(cur);
    return lines.map((l, i) => `<text x="${x}" y="${y + i * lh}" class="${cls}">${esc(l)}</text>`).join('');
  }
  function specialSvg(n, d, w, h) {
    const p = n.props || {};
    if (d.special === 'zone') return `<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" rx="6" class="zone"/><text x="${n.x + 10}" y="${n.y + 18}" class="zt">${esc(p.text || n.name || '')}</text>`;
    if (d.special === 'note') return `<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" rx="3" class="note"/>${wrap(p.text || '', n.x + 8, n.y + 18, w - 16, 'nt', 15)}`;
    if (d.special === 'text') return `<text x="${n.x}" y="${n.y + 16}" class="txt" style="font-size:${p.size || 13}px;font-weight:${p.bold ? 700 : 400}">${esc(p.text || 'Text')}</text>`;
    if (d.special === 'titleblock') {
      const ti = S.doc.title, rows = [[t('project'), ti.project], [t('drawing'), ti.drawing + (ti.rev ? '  /  ' + t('rev') + ' ' + ti.rev : '')], [t('plant'), ti.plant], [t('date'), ti.date + (ti.by ? '   ' + t('by') + ': ' + ti.by : '')]];
      return `<rect x="${n.x}" y="${n.y}" width="${w}" height="${h}" fill="var(--sf)" stroke="var(--ink)" stroke-width="1.4"/><text x="${n.x + 10}" y="${n.y + 20}" class="tbh" style="font-size:14px">${esc(S.doc.name)}</text>` +
        rows.map((r, i) => `<text x="${n.x + 10}" y="${n.y + 40 + i * 15}" class="tbl"><tspan class="tbh">${esc(r[0])}: </tspan>${esc(r[1])}</text>`).join('');
    }
    if (d.special === 'legend') {
      const used = new Set(S.doc.pipes.map(x => x.medium)); const keys = Object.keys(MEDIA).filter(k => used.has(k)); const all = keys.length ? keys : Object.keys(MEDIA);
      const hh = 28 + all.length * 18;
      return `<rect x="${n.x}" y="${n.y}" width="${w}" height="${hh}" fill="var(--sf)" stroke="var(--ink2)"/><text x="${n.x + 10}" y="${n.y + 18}" class="tbh">${esc(t('legend'))}</text>` +
        all.map((k, i) => `<path d="M${n.x + 10} ${n.y + 36 + i * 18}h34" stroke="${MEDIA[k].color}" stroke-width="${MEDIA[k].wide || 2.6}" ${MEDIA[k].dash ? `stroke-dasharray="${MEDIA[k].dash}"` : ''}/><text x="${n.x + 52}" y="${n.y + 40 + i * 18}" class="tbl">${esc(LANG === 'fa' ? MEDIA[k].fa : MEDIA[k].en)}</text>`).join('');
    }
    if (d.special === 'streamtable') {
      const rows = Cr.streamTable(S.doc); const cols = [['no', '#', 30], ['medium', t('medium_'), 96], ['from', '→', 70], ['to', '', 70], ['t', '°C', 44], ['p', 'bar', 44], ['flow', 'kg/s', 56]];
      const rh = 15, hh = 22 + (rows.length + 1) * rh; let x = n.x + 6, head = '', body = '';
      cols.forEach(c => { head += `<text x="${x}" y="${n.y + 16}" class="tbh">${esc(c[1])}</text>`; rows.forEach((r, i) => { const v = c[0] === 'medium' ? (LANG === 'fa' ? (MEDIA[r.medium] || {}).fa : (MEDIA[r.medium] || {}).en) : r[c[0]]; body += `<text x="${x}" y="${n.y + 32 + i * rh}" class="tbl">${esc(v === undefined ? '' : v)}</text>`; }); x += c[2]; });
      return `<rect x="${n.x}" y="${n.y}" width="${Math.max(w, x - n.x + 6)}" height="${hh}" fill="var(--sf)" stroke="var(--ink2)"/>${head}${body}`;
    }
    return '';
  }

  const HALO = 'paint-order:stroke;stroke:var(--sheet);stroke-width:3px';
  function pipeDraw(p) {
    const pts = Cr.route(S.doc, p); if (!pts || pts.length < 2) return { svg: '', pts: null };
    const m = MEDIA[p.medium] || { color: '#888' }, sel = S.selP === p.id, d = 'M' + pts.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L');
    const fb = (p.bind || []).find(b => /flow/i.test((b.label || '') + (b.tag || '')));
    const fv = fb ? curVal(fb) : num((p.props || {}).flow);
    const active = isFinite(fv) ? fv > 1e-6 : true;
    let o = `<path d="${d}" class="pp ${active ? '' : 'idle'}" stroke="${m.color}" stroke-width="${m.wide || 2.4}" ${m.dash ? `stroke-dasharray="${m.dash}"` : ''}/>`;
    if (S.show.flow && active && !['signal', 'electric', 'shaft'].includes(p.medium)) o += `<path d="${d}" class="pp flowanim" stroke="${m.color}" stroke-width="${(m.wide || 2.4) + .2}" opacity=".55"/>`;
    if (sel) o += `<path d="${d}" class="pp" stroke="var(--sel)" stroke-width="${(m.wide || 2.4) + 5}" opacity=".25"/>`;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 70 || p.medium === 'signal') continue;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
      o += `<path d="M-5 -4L4 0L-5 4Z" fill="${m.color}" transform="translate(${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2}) rotate(${ang})"/>`;
    }
    o += `<path d="${d}" class="hit" data-pid="${p.id}"/>`;
    const mid = Cr.pointAt(pts, 0.5);
    if (p.strm !== undefined && p.strm !== '') o += `<g transform="translate(${mid.x} ${mid.y - 14})"><path d="M0 -10L10 0L0 10L-10 0Z" fill="var(--panel)" stroke="${m.color}" stroke-width="1.4"/><text y="1" text-anchor="middle" dominant-baseline="central" class="tbh" style="font-size:9px">${esc(p.strm)}</text></g>`;
    if (p.label) o += `<text x="${mid.x}" y="${mid.y + 16}" text-anchor="middle" class="nm" style="${HALO}">${esc(p.label)}</text>`;
    let vy = mid.y + (p.label ? 29 : 16);
    for (const b of (p.bind || [])) { if (b.show === false) continue; o += `<text x="${mid.x}" y="${vy}" text-anchor="middle" class="vl ${isManual(b) ? 'man' : Cr.statusOf(curVal(b), b)}" style="${HALO}">${esc(bindText(b))}</text>`; vy += 12; }
    return { svg: o, pts };
  }
  function hostPoint(n) {
    if (!n.host) return null; const nb = Cr.bbox(n), cx = nb.x + nb.w / 2, cy = nb.y + nb.h / 2;
    if (n.host.type === 'pipe') { const p = Cr.pipeById(S.doc, n.host.id); if (!p) return null; const pts = Cr.route(S.doc, p); if (!pts) return null; const h = Cr.nearest(pts, [cx, cy]); return [h.x, h.y]; }
    const h = Cr.byId(S.doc, n.host.id); if (!h) return null; const b = Cr.bbox(h);
    return [Math.max(b.x, Math.min(b.x + b.w, cx)), Math.max(b.y, Math.min(b.y + b.h, cy))];
  }
  function labelsSvg(n) {
    const d = symOf(n); if (!d || d.special || d.tiny) return '';
    const b = Cr.bbox(n), cx = b.x + b.w / 2; let y = b.y + b.h + 12, o = '';
    if (d.cat === 'inst' && !d.inline) {
      (n.bind || []).filter(x => x.show !== false).forEach((bd, i) => { o += `<text x="${b.x + b.w + 4}" y="${b.y + 12 + i * 12}" class="vl ${isManual(bd) ? 'man' : Cr.statusOf(curVal(bd), bd)}" style="${HALO}">${esc(fmt(curVal(bd)) + (bd.unit ? ' ' + bd.unit : ''))}</text>`; });
      if (n.tag) o += `<text x="${cx}" y="${b.y + b.h + 11}" text-anchor="middle" class="tg" style="font-size:9.5px;${HALO}">${esc(n.tag)}</text>`;
      return o;
    }
    if (n.tag) { o += `<text x="${cx}" y="${y}" text-anchor="middle" class="tg" style="${HALO}">${esc(n.tag)}</text>`; y += 11; }
    if (n.name) { o += `<text x="${cx}" y="${y}" text-anchor="middle" class="nm" style="${HALO}">${esc(n.name)}</text>`; y += 11; }
    for (const bd of (n.bind || [])) { if (bd.show === false) continue; o += `<text x="${cx}" y="${y + 1}" text-anchor="middle" class="vl ${isManual(bd) ? 'man' : Cr.statusOf(curVal(bd), bd)}" style="${HALO}">${esc(bindText(bd))}</text>`; y += 12; }
    return o;
  }
  function overlay(geo) {
    let o = ''; const showPorts = new Set();
    if (S.tool === 'pipe' || (S.drag && S.drag.type === 'pipe')) S.doc.nodes.forEach(n => showPorts.add(n.id)); else if (S.hover) showPorts.add(S.hover);
    S.selN.forEach(id => showPorts.add(id));
    for (const id of showPorts) {
      const n = Cr.byId(S.doc, id), d = n && symOf(n); if (!d || !d.ports) continue;
      for (const p of d.ports) {
        const w = Cr.portWorld(n, p.id); if (!w) continue; let cls = 'port';
        if (S.drag && S.drag.type === 'pipe') { const fn = Cr.byId(S.doc, S.drag.from.n), pa = Cr.portDef(fn, S.drag.from.p), med = S.drag.medium; cls += Cr.portAccepts(p, med) && Cr.portAccepts(pa, med) && n.id !== S.drag.from.n ? ' hot' : ' bad'; }
        o += `<circle class="${cls}" cx="${w.x}" cy="${w.y}" r="${5 / Math.max(.6, S.view.k) + 1}" data-pn="${n.id}" data-pp="${p.id}"><title>${esc(p.label || p.id)}</title></circle>`;
      }
    }
    for (const id of S.selN) {
      const n = Cr.byId(S.doc, id); if (!n) continue; const b = Cr.bbox(n), pad = 4;
      o += `<rect class="selbox" x="${b.x - pad}" y="${b.y - pad}" width="${b.w + 2 * pad}" height="${b.h + 2 * pad}"/>`;
      if (S.selN.size === 1 && !((n.rot || 0) % 180) && !symOf(n).tiny) for (const [hx, hy, c] of [[b.x + b.w + pad, b.y + b.h + pad, 'se'], [b.x - pad, b.y + b.h + pad, 'sw'], [b.x + b.w + pad, b.y - pad, 'ne'], [b.x - pad, b.y - pad, 'nw']]) o += `<rect class="hdl" x="${hx - 4}" y="${hy - 4}" width="8" height="8" data-hd="${c}" style="cursor:${c}-resize"/>`;
    }
    if (S.selP) { const g = geo[S.selP]; if (g) for (let i = 1; i < g.length - 2; i++) { const a = g[i], b = g[i + 1]; o += `<rect class="hdl" x="${(a[0] + b[0]) / 2 - 4}" y="${(a[1] + b[1]) / 2 - 4}" width="8" height="8" data-seg="${i}" style="cursor:${Math.abs(a[0] - b[0]) < 1 ? 'ew' : 'ns'}-resize"/>`; } }
    if (S.drag && S.drag.type === 'rubber') { const r = S.drag.rect; o += `<rect class="band" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`; }
    if (S.drag && S.drag.type === 'pipe' && S.drag.cur) { const a = Cr.portWorld(Cr.byId(S.doc, S.drag.from.n), S.drag.from.p); o += `<path d="M${a.x} ${a.y}L${S.drag.cur[0]} ${S.drag.cur[1]}" class="pp" stroke="var(--sel)" stroke-width="2" stroke-dasharray="6 4"/>`; }
    if (S.ghost) { const d = Sy.byKey[S.ghost.k]; o += `<g opacity=".55" transform="translate(${S.ghost.x - d.w / 2} ${S.ghost.y - d.h / 2})" class="sy">${d.svg}</g>`; }
    return o;
  }
  let raf = 0;
  function draw(now) { if (now) { if (raf) { cancelAnimationFrame(raf); raf = 0; } render(); return; } if (raf) return; raf = requestAnimationFrame(() => { raf = 0; render(); }); }
  function render() {
    const doc = S.doc, sh = doc.sheet, v = S.view, g = sh.grid || 20, geo = {};
    let pipes = '', hosts = '', nodes = '', zones = '', labels = '', hit = '', zoneHit = '';
    for (const p of doc.pipes) { const r = pipeDraw(p); pipes += r.svg; if (r.pts) geo[p.id] = r.pts; }
    for (const n of doc.nodes) {
      const d = symOf(n); if (!d) continue; const b = Cr.bbox(n);
      const g1 = `<g class="nd st-${nodeStatus(n)}" data-id="${n.id}">${nodeSvg(n)}</g>`;
      if (d.special === 'zone') { zones += g1; zoneHit += `<path d="M${b.x} ${b.y}h${b.w}v${b.h}h${-b.w}Z" fill="none" stroke="transparent" stroke-width="14" data-id="${n.id}" style="cursor:move"/>`; }
      else { nodes += g1; labels += labelsSvg(n); hit += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="transparent" data-id="${n.id}" style="cursor:move"/>`; }
      if (n.host) { const hp = hostPoint(n); if (hp) hosts += `<path class="hostln" d="M${b.x + b.w / 2} ${b.y + b.h / 2}L${hp[0]} ${hp[1]}"/>`; }
    }
    S.geo = geo;
    cv.innerHTML = `<defs><pattern id="gp" width="${g}" height="${g}" patternUnits="userSpaceOnUse"><path d="M${g} 0H0V${g}" fill="none" stroke="var(--grid)" stroke-width=".6"/></pattern></defs><style>${DRAWCSS}</style>
    <g id="world" transform="translate(${v.x} ${v.y}) scale(${v.k})"><rect width="${sh.w}" height="${sh.h}" fill="var(--sheet)" stroke="var(--line)" stroke-width="${1 / v.k}"/>${S.show.grid ? `<rect width="${sh.w}" height="${sh.h}" fill="url(#gp)"/>` : ''}
    <g id="zones">${zones}</g><g id="pipes">${pipes}</g><g id="hosts">${hosts}</g><g id="nodes">${nodes}</g><g id="labels">${labels}</g><g id="hits">${hit}${zoneHit}</g><g id="ov">${overlay(geo)}</g></g>`;
    mini(); status();
  }
  function mini() {
    const m = $('mini'); if (!m) return; m.style.display = S.show.mini ? '' : 'none'; if (!S.show.mini) return;
    const b = Cr.docBBox(S.doc, 80), r = rectOf(), vx = -S.view.x / S.view.k, vy = -S.view.y / S.view.k, vw = r.width / S.view.k, vh = r.height / S.view.k;
    const x0 = Math.min(b.x, vx), y0 = Math.min(b.y, vy), x1 = Math.max(b.x + b.w, vx + vw), y1 = Math.max(b.y + b.h, vy + vh);
    S.miniB = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    m.innerHTML = `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" preserveAspectRatio="xMidYMid meet">${S.doc.nodes.map(n => { const q = Cr.bbox(n); return `<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="var(--ink2)" opacity=".55"/>`; }).join('')}<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="color-mix(in srgb,var(--sel) 18%,transparent)" stroke="var(--sel)" stroke-width="${Math.max(2, (x1 - x0) / 120)}"/></svg>`;
  }
  function status() {
    const el = $('status'); if (!el) return; const c = S.issues.filter(i => i.level !== 'info').length;
    el.innerHTML = `<span>${t('zoom')}: <b>${Math.round(S.view.k * 100)}%</b></span><span>x ${S.cursor[0].toFixed(0)}  y ${S.cursor[1].toFixed(0)}</span><span>${S.doc.nodes.length} ${t('items')} · ${S.doc.pipes.length} ${t('pipe')}</span><span>${S.selN.size + (S.selP ? 1 : 0)} ${t('selected')}</span><span style="margin-inline-start:auto">${c ? '⚠ ' + c + ' ' + t('issues') : '✓'}</span><span>${t('autosave')}</span>`;
  }

  // ------------------------------------------------------------------ editing operations
  const snapW = v => (S.doc.sheet.snap ? Cr.snapV(v, S.doc.sheet.grid) : v);
  const selNodes = () => [...S.selN].map(id => Cr.byId(S.doc, id)).filter(Boolean);
  function toast(msg) { const el = $('toast'); el.textContent = msg; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => (el.style.display = 'none'), 1800); }
  function nearestPipe(x, y, maxd) {
    let best = null;
    for (const p of S.doc.pipes) { const g = S.geo[p.id] || Cr.route(S.doc, p); if (!g) continue; const h = Cr.nearest(g, [x, y]); if (h.d < maxd && (!best || h.d < best.d)) best = { p, h, d: h.d, g }; }
    return best;
  }
  function placeAt(k, x, y) {
    const d = Sy.byKey[k]; if (!d) return null;
    const n = Cr.addNode(S.doc, k, 0, 0), [w, h] = Cr.size(n);
    n.x = snapW(x - w / 2); n.y = snapW(y - h / 2);
    if (d.special === 'text') { n.props.text = LANG === 'fa' ? 'متن' : 'Text'; }
    if (d.special === 'zone') { n.props.text = LANG === 'fa' ? 'محدوده' : 'Zone'; }
    if (d.special === 'note') { n.props.text = LANG === 'fa' ? 'یادداشت…' : 'Note…'; }
    if (d.inline) { const np = nearestPipe(x, y, 16 + 10 / S.view.k); if (np) Cr.insertInline(S.doc, np.p.id, n.id, np.h.x, np.h.y); }
    else if (d.cat === 'inst' && !d.free) {
      const np = nearestPipe(x, y, 48 + 20 / S.view.k);
      if (np) {
        n.host = { type: 'pipe', id: np.p.id };
        const a = np.g[np.h.seg], b = np.g[np.h.seg + 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
        const side = Math.sign((x - np.h.x) * (-dy / L) + (y - np.h.y) * (dx / L)) || -1;
        n.x = snapW(np.h.x + (-dy / L) * side * 46 - w / 2); n.y = snapW(np.h.y + (dx / L) * side * 46 - h / 2);
      } else {
        const hn = S.doc.nodes.find(o => o.id !== n.id && symOf(o) && !symOf(o).special && symOf(o).cat !== 'inst' && (() => { const bb = Cr.bbox(o); return x > bb.x - 24 && x < bb.x + bb.w + 24 && y > bb.y - 24 && y < bb.y + bb.h + 24; })());
        if (hn) n.host = { type: 'node', id: hn.id };
      }
    }
    S.selN = new Set([n.id]); S.selP = null; commit(); draw(true); panel(); return n;
  }
  function deleteSel() {
    if (!S.selN.size && !S.selP) return;
    for (const id of S.selN) Cr.removeNode(S.doc, id); if (S.selP) Cr.removePipe(S.doc, S.selP);
    S.selN.clear(); S.selP = null; commit(); draw(true); panel();
  }
  function copySel() {
    const ids = new Set(S.selN); if (!ids.size) return;
    S.clip = { nodes: selNodes().map(Cr.clone), pipes: S.doc.pipes.filter(p => ids.has(p.a.n) && ids.has(p.b.n)).map(Cr.clone) }; toast(t('copied'));
  }
  function pasteClip(off) {
    if (!S.clip) return; const map = {}, o = off === undefined ? 40 : off; S.selN.clear(); S.selP = null;
    for (const n0 of S.clip.nodes) { const n = Cr.clone(n0); map[n.id] = n.id = Cr.uid(S.doc, 'n'); n.x += o; n.y += o; if (n.tag && !symOf(n).special) n.tag = Cr.nextTag(S.doc, n.k) || n.tag; S.doc.nodes.push(n); S.selN.add(n.id); }
    for (const n of S.doc.nodes) if (map[n.host && n.host.id] === undefined && n.host && S.selN.has(n.id)) n.host = null;
    for (const p0 of S.clip.pipes) { const p = Cr.clone(p0); p.id = Cr.uid(S.doc, 'p'); p.a.n = map[p.a.n]; p.b.n = map[p.b.n]; p.pts = (p.pts || []).map(q => [q[0] + o, q[1] + o]); S.doc.pipes.push(p); }
    S.clip.nodes.forEach(n => { n.x += 0; }); commit(); draw(true); panel();
  }
  function dupSel() { copySel(); pasteClip(40); }
  function rotSel(d) { selNodes().forEach(n => { n.rot = (((n.rot || 0) + d) % 360 + 360) % 360; }); commit(); draw(true); panel(); }
  function flipSel() { selNodes().forEach(n => { n.flip = !n.flip; }); commit(); draw(true); }
  function reorder(front) {
    const ids = S.selN; const sel = S.doc.nodes.filter(n => ids.has(n.id)), rest = S.doc.nodes.filter(n => !ids.has(n.id));
    S.doc.nodes = front ? rest.concat(sel) : sel.concat(rest); commit(); draw(true);
  }
  function nudge(dx, dy) { selNodes().forEach(n => { n.x += dx; n.y += dy; }); if (S.selN.size) { commit(); draw(true); } }
  function selectAll() { S.selN = new Set(S.doc.nodes.map(n => n.id)); S.selP = null; draw(true); panel(); }
  function reversePipe(p) { const a = p.a; p.a = p.b; p.b = a; p.pts = (p.pts || []).slice().reverse(); commit(); draw(true); }

  function autoMedium(pa, pb) {
    const specific = x => (x && x.media && !x.media.includes('*') ? x.media.filter(m => MEDIA[m]) : []);
    const A = specific(pa), B = specific(pb);
    const both = A.filter(m => B.includes(m)); if (both.length) return both[0];
    if (A.length && B.length) return A[0];
    if (A.length) return A[0]; if (B.length) return B[0]; return S.medium;
  }
  function connect(a, b, medium) {
    if (a.n === b.n && a.p === b.p) return null;
    const na = Cr.byId(S.doc, a.n), nb = Cr.byId(S.doc, b.n); if (!na || !nb) return null;
    const m = medium || autoMedium(Cr.portDef(na, a.p), Cr.portDef(nb, b.p));
    // direction: from an output-looking port to an input-looking one is not knowable in general; keep drag direction
    const p = Cr.addPipe(S.doc, a, b, m); S.selP = p.id; S.selN.clear(); return p;
  }
  function portAt(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY); if (!el) return null;
    if (el.dataset && el.dataset.pn) return { n: el.dataset.pn, p: el.dataset.pp };
    const nid = el.dataset && el.dataset.id; if (!nid) return null;
    const n = Cr.byId(S.doc, nid), d = symOf(n); if (!n || !d || !d.ports || !d.ports.length) return null;
    const [wx, wy] = toWorld(e), used = Cr.portUsage(S.doc); let best = null;
    for (const p of d.ports) { const w = Cr.portWorld(n, p.id); const dist = Math.hypot(w.x - wx, w.y - wy) + (used[n.id + ':' + p.id] ? 40 : 0); if (!best || dist < best.dist) best = { dist, n: n.id, p: p.id }; }
    return best ? { n: best.n, p: best.p } : null;
  }

  // ------------------------------------------------------------------ pointer interaction
  let space = false;
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => { e.preventDefault(); const r = rectOf(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))); }, { passive: false });
  cv.addEventListener('pointerdown', e => {
    cv.focus && cv.focus(); const el = e.target, [wx, wy] = toWorld(e), ds = el.dataset || {};
    if (e.button === 1 || e.button === 2 || space || S.tool === 'pan') { S.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y }; cv.setPointerCapture(e.pointerId); return; }
    if (e.button !== 0) return;
    if (S.arm) { placeAt(S.arm, wx, wy); if (!e.shiftKey) setArm(null); return; }
    if (S.tool === 'text') { placeAt('text', wx, wy); setTool('select'); return; }
    if (ds.pn) { const nn = Cr.byId(S.doc, ds.pn); const med = autoMedium(Cr.portDef(nn, ds.pp), null); S.drag = { type: 'pipe', from: { n: ds.pn, p: ds.pp }, medium: med === S.medium && !MEDIA[med] ? 'air' : med, cur: [wx, wy] }; cv.setPointerCapture(e.pointerId); draw(true); return; }
    if (ds.hd) { const n = Cr.byId(S.doc, [...S.selN][0]); S.drag = { type: 'resize', n, h: ds.hd, b0: Cr.bbox(n) }; cv.setPointerCapture(e.pointerId); return; }
    if (ds.seg !== undefined) { const p = Cr.pipeById(S.doc, S.selP), g = S.geo[S.selP]; S.drag = { type: 'seg', p, i: +ds.seg, g: g.map(q => q.slice()), vert: Math.abs(g[+ds.seg][0] - g[+ds.seg + 1][0]) < 1 }; cv.setPointerCapture(e.pointerId); return; }
    if (ds.id) {
      if (e.shiftKey) { S.selN.has(ds.id) ? S.selN.delete(ds.id) : S.selN.add(ds.id); } else if (!S.selN.has(ds.id)) { S.selN = new Set([ds.id]); }
      S.selP = null;
      const lead = Cr.byId(S.doc, ds.id); S.drag = { type: 'move', sx: wx, sy: wy, starts: selNodes().map(n => [n, n.x, n.y]), lead: [lead.x, lead.y], pipes: S.doc.pipes.filter(p => (p.pts || []).length && S.selN.has(p.a.n) && S.selN.has(p.b.n)).map(p => [p, p.pts.map(q => q.slice())]), moved: false };
      cv.setPointerCapture(e.pointerId); draw(true); panel(); return;
    }
    if (ds.pid) { S.selP = ds.pid; S.selN.clear(); draw(true); panel(); return; }
    if (!e.shiftKey) { S.selN.clear(); S.selP = null; }
    S.drag = { type: 'rubber', x0: wx, y0: wy, rect: { x: wx, y: wy, w: 0, h: 0 }, add: e.shiftKey }; cv.setPointerCapture(e.pointerId); draw(true); panel();
  });
  cv.addEventListener('pointermove', e => {
    const [wx, wy] = toWorld(e); S.cursor = [wx, wy]; const dg = S.drag;
    if (!dg) {
      const id = e.target.dataset && e.target.dataset.id; if (id !== S.hover && S.tool !== 'pipe') { S.hover = id || null; draw(); }
      if (S.arm) { S.ghost = { k: S.arm, x: snapW(wx), y: snapW(wy) }; draw(); } return;
    }
    if (dg.type === 'pan') { S.view.x = dg.vx + e.clientX - dg.sx; S.view.y = dg.vy + e.clientY - dg.sy; draw(); return; }
    if (dg.type === 'move') {
      const rdx = wx - dg.sx, rdy = wy - dg.sy; if (!dg.moved && Math.hypot(rdx, rdy) * S.view.k < 3) return; dg.moved = true;
      const dx = snapW(dg.lead[0] + rdx) - dg.lead[0], dy = snapW(dg.lead[1] + rdy) - dg.lead[1];
      for (const [n, x0, y0] of dg.starts) { n.x = x0 + dx; n.y = y0 + dy; }
      for (const [p, pts] of dg.pipes) p.pts = pts.map(q => [q[0] + dx, q[1] + dy]);
      draw(); return;
    }
    if (dg.type === 'resize') {
      const n = dg.n, b = dg.b0, g = S.doc.sheet.snap ? S.doc.sheet.grid : 1; let x = b.x, y = b.y, w = b.w, h = b.h; const X = Cr.snapV(wx, g), Y = Cr.snapV(wy, g);
      if (dg.h.includes('e')) w = Math.max(10, X - b.x); if (dg.h.includes('s')) h = Math.max(10, Y - b.y);
      if (dg.h.includes('w')) { w = Math.max(10, b.x + b.w - X); x = b.x + b.w - w; } if (dg.h.includes('n')) { h = Math.max(10, b.y + b.h - Y); y = b.y + b.h - h; }
      n.x = x; n.y = y; n.w = w; n.h = h; draw(); return;
    }
    if (dg.type === 'seg') {
      const g = dg.g.map(q => q.slice()), i = dg.i; const v = dg.vert ? Cr.snapV(wx, S.doc.sheet.snap ? S.doc.sheet.grid : 1) : Cr.snapV(wy, S.doc.sheet.snap ? S.doc.sheet.grid : 1);
      if (dg.vert) { g[i][0] = v; g[i + 1][0] = v; } else { g[i][1] = v; g[i + 1][1] = v; }
      dg.p.pts = g.slice(1, -1); draw(); return;
    }
    if (dg.type === 'pipe') { dg.cur = [wx, wy]; draw(); return; }
    if (dg.type === 'rubber') { dg.rect = { x: Math.min(dg.x0, wx), y: Math.min(dg.y0, wy), w: Math.abs(wx - dg.x0), h: Math.abs(wy - dg.y0) }; draw(); }
  });
  cv.addEventListener('pointerup', e => {
    const dg = S.drag; S.drag = null; if (!dg) return;
    try { cv.releasePointerCapture(e.pointerId); } catch (x) { /* not captured */ }
    if (dg.type === 'move') { if (dg.moved) commit(); }
    else if (dg.type === 'resize' || dg.type === 'seg') commit();
    else if (dg.type === 'pipe') {
      const tgt = portAt(e);
      if (tgt && !(tgt.n === dg.from.n && tgt.p === dg.from.p)) { const p = connect(dg.from, tgt); if (p) { commit(); panel(); } }
    } else if (dg.type === 'rubber') {
      const r = dg.rect; if (r.w > 3 || r.h > 3) { for (const n of S.doc.nodes) { const b = Cr.bbox(n); if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) S.selN.add(n.id); } }
      panel();
    }
    draw(true);
  });
  cv.addEventListener('dblclick', e => { const id = e.target.dataset && e.target.dataset.id; if (id) { S.selN = new Set([id]); setTab('props'); draw(true); panel(); const f = document.querySelector('[data-b="n.tag"]'); if (f) { f.focus(); f.select(); } } });
  cv.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  cv.addEventListener('drop', e => { e.preventDefault(); const k = e.dataTransfer.getData('text/plain'); if (Sy.byKey[k]) { const [wx, wy] = toWorld(e); placeAt(k, wx, wy); setArm(null); } });
  cv.addEventListener('pointerleave', () => { if (S.hover || S.ghost) { S.hover = null; S.ghost = null; draw(); } });
  $('mini').addEventListener('pointerdown', e => {
    const b = S.miniB; if (!b) return; const r = $('mini').getBoundingClientRect(), sc = Math.min(r.width / b.w, r.height / b.h), ox = (r.width - b.w * sc) / 2, oy = (r.height - b.h * sc) / 2;
    const wx = b.x + (e.clientX - r.left - ox) / sc, wy = b.y + (e.clientY - r.top - oy) / sc, cr = rectOf(); S.view.x = cr.width / 2 - wx * S.view.k; S.view.y = cr.height / 2 - wy * S.view.k; draw(true);
  });
  window.addEventListener('keydown', e => { if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(document.activeElement.tagName)) { space = true; cv.style.cursor = 'grab'; e.preventDefault(); } });
  window.addEventListener('keyup', e => { if (e.code === 'Space') { space = false; cv.style.cursor = ''; } });

  function setTool(tl) { S.tool = tl; if (tl !== 'select') setArm(null); document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tl ? 'true' : 'false')); cv.style.cursor = tl === 'pan' ? 'grab' : tl === 'pipe' ? 'crosshair' : tl === 'text' ? 'text' : ''; draw(true); }
  function setArm(k) {
    S.arm = k; S.ghost = null; document.querySelectorAll('.pal-item').forEach(b => b.classList.toggle('armed', b.dataset.k === k));
    const h = $('hint'); h.style.display = k ? 'block' : 'none'; h.textContent = k ? t('clickToPlace') : ''; cv.style.cursor = k ? 'copy' : ''; draw(true);
  }

  window.addEventListener('keydown', e => {
    const tag = document.activeElement && document.activeElement.tagName; if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), st = e.shiftKey ? 10 : 1;
    if (mod && k === 'z') { e.preventDefault(); restore(e.shiftKey ? S.hp + 1 : S.hp - 1); }
    else if (mod && k === 'y') { e.preventDefault(); restore(S.hp + 1); }
    else if (mod && k === 'c') { e.preventDefault(); copySel(); } else if (mod && k === 'v') { e.preventDefault(); pasteClip(); }
    else if (mod && k === 'd') { e.preventDefault(); dupSel(); } else if (mod && k === 'a') { e.preventDefault(); selectAll(); }
    else if (mod && k === 's') { e.preventDefault(); saveFile(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); }
    else if (e.key === 'Escape') { setArm(null); S.selN.clear(); S.selP = null; setTool('select'); panel(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-st * 5, 0); } else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(st * 5, 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); nudge(0, -st * 5); } else if (e.key === 'ArrowDown') { e.preventDefault(); nudge(0, st * 5); }
    else if (!mod && k === 'r') rotSel(e.shiftKey ? -90 : 90); else if (!mod && k === 'f') flipSel();
    else if (!mod && k === 'v') setTool('select'); else if (!mod && k === 'p') setTool('pipe'); else if (!mod && k === 't') setTool('text'); else if (!mod && k === 'h') setTool('pan');
    else if (!mod && k === 'g') { S.show.grid = !S.show.grid; draw(true); }
    else if (k === '+' || k === '=') { const r = rectOf(); zoomAt(r.width / 2, r.height / 2, 1.2); } else if (k === '-') { const r = rectOf(); zoomAt(r.width / 2, r.height / 2, 1 / 1.2); }
    else if (k === '0') { fit(); draw(true); } else if (k === '1') { const r = rectOf(); zoomAt(r.width / 2, r.height / 2, 1 / S.view.k); }
  });

  // ------------------------------------------------------------------ file / export
  function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  const fname = ext => (S.doc.name || 'pfd').replace(/[^\w؀-ۿ.-]+/g, '_') + ext;
  function saveFile() { download(fname('.ppee-pfd.json'), new Blob([JSON.stringify(S.doc, null, 1)], { type: 'application/json' })); toast(t('saved')); }
  function svgString() {
    const nodesBox = S.doc.nodes.length ? Cr.docBBox(S.doc, 50) : { x: 0, y: 0, w: S.doc.sheet.w, h: S.doc.sheet.h };
    const keep = ['zones', 'pipes', 'hosts', 'nodes', 'labels'].map(id => { const g = cv.querySelector('#' + id); return g ? g.outerHTML : ''; }).join('');
    const cs = getComputedStyle(document.documentElement), val = n => (cs.getPropertyValue('--' + n) || '').trim();
    let body = `<style>${DRAWCSS}</style><rect x="${nodesBox.x}" y="${nodesBox.y}" width="${nodesBox.w}" height="${nodesBox.h}" fill="var(--sheet)"/>${keep}`;
    body = body.replace(/var\(--([a-z0-9]+)\)/g, (m, n) => val(n) || m).replace(/class="flowanim"|flowanim/g, 'fx');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${nodesBox.x} ${nodesBox.y} ${nodesBox.w} ${nodesBox.h}" width="${nodesBox.w}" height="${nodesBox.h}">${body}</svg>`;
  }
  function exportSvg() { download(fname('.svg'), new Blob([svgString()], { type: 'image/svg+xml' })); }
  function exportPng() {
    const s = svgString(), m = /viewBox="([\d.\- ]+)"/.exec(s)[1].split(' ').map(Number), sc = 2;
    const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = Math.min(8000, m[2] * sc); c.height = Math.min(8000, m[3] * sc); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); c.toBlob(b => download(fname('.png'), b)); };
    img.src = URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' }));
  }
  function openFile(file) {
    const r = new FileReader(); r.onload = () => { try { const v = Cr.validateDoc(JSON.parse(r.result)); if (!v.ok) throw new Error(v.errors.join('; ')); setDoc(v.doc); } catch (e) { toast(t('fileError') + ': ' + e.message); } }; r.readAsText(file);
  }
  const VK = 'ppee.studio.ver';
  const getVers = () => { try { return JSON.parse(LS.get(VK, '[]')); } catch (e) { return []; } };
  function saveVersion(note) { const v = getVers(); v.unshift({ id: Date.now(), label: note || '', savedAt: new Date().toISOString().slice(0, 19).replace('T', ' '), doc: S.doc }); LS.set(VK, JSON.stringify(v.slice(0, 15))); toast(t('saved')); }

  // ------------------------------------------------------------------ data series
  function setSeries(s, keepIdx) {
    S.series = s; if (!keepIdx) S.idx = 0; stopPlay(); revalidate(); dock(); draw(true); panel();
  }
  function startPlay() { if (!S.series || S.series.n < 2) return; S.playing = true; clearInterval(S.timer); S.timer = setInterval(() => { S.idx = S.idx + S.speed >= S.series.n ? 0 : S.idx + S.speed; dockTime(); draw(); if (S.tab === 'data') dataStatsLive(); }, 120); dock(); }
  function stopPlay() { S.playing = false; clearInterval(S.timer); }
  function importCsv(text) {
    try { const s = Cr.parseWide(text); setSeries(s); toast(`${s.n} ${t('rows')}, ${s.names.length} ${t('tagsN')}${s.skipped ? ', ' + s.skipped + ' ' + t('skipped') : ''}`); return true; }
    catch (e) { toast(t('fileError') + ': ' + e.message); return false; }
  }
  function loadApiJson(text) {
    try { const j = JSON.parse(text); const s = Cr.seriesFromApi(j); if (!s.names.length) throw new Error('no numeric result fields'); setSeries(s); toast(`${s.names.length} ${t('tagsN')}`); return true; }
    catch (e) { toast(t('fileError') + ': ' + e.message); return false; }
  }

  // ------------------------------------------------------------------ chrome: toolbar, palette, dock
  const Ic = { sel: '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M3 2l9 6-4 1-2 4z" fill="currentColor"/></svg>', pipe: '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M2 12h6V4h6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>', text: '<b>T</b>', pan: '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M8 1v14M1 8h14" stroke="currentColor" stroke-width="1.6"/></svg>' };
  function menu(id, label, items) {
    return `<div class="menu" id="m_${id}"><button class="btn" data-menu="${id}">${label} ▾</button><div class="pop">${items.map(i => i === '-' ? '<hr>' : `<button data-act="${i[0]}"><span>${i[1]}</span><kbd>${i[2] || ''}</kbd></button>`).join('')}</div></div>`;
  }
  function chrome() {
    document.documentElement.lang = LANG; document.documentElement.dir = LANG === 'fa' ? 'rtl' : 'ltr';
    const tpls = (window.Templates ? Templates.LIST : []).map(x => ['tpl:' + x.id, t(x.name)]);
    $('top').innerHTML = `<span class="brand"><i></i>${t('app')}</span>
    <button class="btn icon mobbtn" data-act="togL" aria-label="${t('palette')}">☰</button>
    ${menu('file', t('file'), [...tpls, '-', ['open', t('open'), ''], ['save', t('save'), 'Ctrl+S'], ['svg', t('exportSvg')], ['png', t('exportPng')], ['print', t('print')]])}
    ${menu('edit', t('edit'), [['undo', t('undo'), 'Ctrl+Z'], ['redo', t('redo'), 'Ctrl+Y'], '-', ['copy', t('copy'), 'Ctrl+C'], ['paste', t('paste'), 'Ctrl+V'], ['dup', t('dup'), 'Ctrl+D'], ['del', t('del'), 'Del'], ['all', t('selectAll'), 'Ctrl+A'], '-', ['rotate', t('rotate'), 'R'], ['flip', t('flip'), 'F'], ['front', t('front')], ['back', t('back')]])}
    ${menu('view', t('view'), [['fit', t('fit'), '0'], ['fitSheet', t('fitSheet')], ['z100', t('zoom100'), '1'], '-', ['grid', t('grid'), 'G'], ['snap', t('snap')], ['mini', t('minimap')], ['flow', t('flowAnim')], '-', ['theme', t('theme')], ['lang', t('lang')]])}
    <div class="grp" role="toolbar">${[['select', Ic.sel, 'toolSelect'], ['pipe', Ic.pipe, 'toolPipe'], ['text', Ic.text, 'toolText'], ['pan', Ic.pan, 'toolPan']].map(([k, i, l]) => `<button class="btn icon" data-tool="${k}" title="${t(l)}" aria-label="${t(l)}" aria-pressed="${S.tool === k}">${i}</button>`).join('')}</div>
    <div class="grp"><label class="row" style="margin:0" title="${t('medium')}"><select id="medsel" aria-label="${t('medium')}">${Object.keys(MEDIA).map(k => `<option value="${k}" ${k === S.medium ? 'selected' : ''}>${esc(LANG === 'fa' ? MEDIA[k].fa : MEDIA[k].en)}</option>`).join('')}</select></label></div>
    <div class="grp"><button class="btn icon" id="b_undo" data-act="undo" aria-label="${t('undo')}" title="${t('undo')}">↶</button><button class="btn icon" id="b_redo" data-act="redo" aria-label="${t('redo')}" title="${t('redo')}">↷</button></div>
    <div class="grp"><button class="btn" data-act="rotate" title="R">⟳ ${t('rotate')}</button><button class="btn" data-act="del" title="Del">✕</button></div>
    <span style="flex:1"></span><button class="btn mobbtn" data-act="togR">⚙</button>`;
    $('zoomctl').innerHTML = `<button class="btn icon" data-act="zin" aria-label="${t('zoomIn')}">+</button><button class="btn icon" data-act="zout" aria-label="${t('zoomOut')}">−</button><button class="btn icon" data-act="fit" aria-label="${t('fit')}">⤢</button>`;
    palette(); updUndo(); dock();
  }
  function palette() {
    const q = S.q.trim().toLowerCase();
    const cats = Sy.CAT.map(([id, fa, en]) => {
      const items = Sy.LIST.filter(d => d.cat === id && (!q || (d.fa + ' ' + d.en + ' ' + d.k).toLowerCase().includes(q)));
      if (!items.length) return '';
      return `<details ${q || id === 'pm' || id === 'inst' && false ? 'open' : ''} data-cat="${id}"><summary>${LANG === 'fa' ? fa : en}<span>${items.length}</span></summary><div class="grid">${items.map(d => `<button class="pal-item" draggable="true" data-k="${d.k}" title="${esc(d.fa + ' / ' + d.en)}"><span style="display:contents">${symThumb(d)}</span><span>${esc(symName(d))}</span></button>`).join('')}</div></details>`;
    }).join('');
    const keepOpen = new Set([...document.querySelectorAll('#left details[open]')].map(d => d.dataset.cat));
    $('left').innerHTML = `<h3>${t('palette')} <span style="float:inline-end;font-weight:400">${Sy.LIST.length}</span></h3><input class="search" id="q" type="search" placeholder="${t('search')}" value="${esc(S.q)}" aria-label="${t('search')}"><div class="pal" id="pal">${cats}</div>`;
    document.querySelectorAll('#left details').forEach(d => { if (keepOpen.has(d.dataset.cat) || (!keepOpen.size && ['pm', 'cp'].includes(d.dataset.cat))) d.open = true; });
    const qi = $('q'); if (S.q) { qi.focus(); qi.setSelectionRange(S.q.length, S.q.length); }
  }
  function dockTime() { const l = $('tlab'), r = $('tpos'); if (!S.series) return; if (l) l.textContent = Cr.fmtTime(S.series.times[Math.min(S.idx, S.series.n - 1)]); if (r) r.value = S.idx; }
  function dock() {
    const s = S.series;
    $('dock').innerHTML = `<button class="btn" data-act="csvFile">${t('importData')}</button><button class="btn" data-act="csvPaste">${t('pasteCsv')}</button><button class="btn" data-act="apiLoad">${t('loadApi')}</button><button class="btn" data-act="demo">${t('demoData')}</button><button class="btn" data-act="ana">${t('anaMenu')}</button>${s ? `<button class="btn danger" data-act="clearData">${t('clearData')}</button>` : ''}
    <div class="tl">${s && s.n > 1 ? `<button class="btn icon" data-act="play" aria-label="${S.playing ? t('pause') : t('play')}">${S.playing ? '❚❚' : '▶'}</button><input type="range" id="tpos" min="0" max="${s.n - 1}" value="${S.idx}" aria-label="time"><select id="tspd" aria-label="${t('speed')}">${[1, 4, 12, 36].map(v => `<option value="${v}" ${v === S.speed ? 'selected' : ''}>${v}×</option>`).join('')}</select><span class="lab" id="tlab"></span>` : `<span class="lab">${s ? s.names.length + ' ' + t('tagsN') : t('noData')}</span>`}</div>`;
    dockTime();
  }

  // ------------------------------------------------------------------ right panel
  function setTab(x) { S.tab = x; }
  const getRoot = r => (r === 'n' ? (S.selN.size === 1 ? Cr.byId(S.doc, [...S.selN][0]) : null) : r === 'p' ? (S.selP ? Cr.pipeById(S.doc, S.selP) : null) : r === 'd' ? S.doc : null);
  function setPath(path, raw, type) {
    const seg = path.split('.'); let o = getRoot(seg[0]); if (!o) return false;
    for (let i = 1; i < seg.length - 1; i++) { if (o[seg[i]] === undefined || o[seg[i]] === null) o[seg[i]] = /^\d+$/.test(seg[i + 1]) ? [] : {}; o = o[seg[i]]; }
    const last = seg[seg.length - 1]; let v = raw;
    if (type === 'num') v = raw === '' ? '' : Number(raw); else if (type === 'bool') v = !!raw; else if (type === 'int') v = parseInt(raw, 10) || 0;
    if (type === 'num' && v !== '' && !isFinite(v)) return false;
    if (v === '' && (type === 'num') && seg.includes('props')) delete o[last]; else o[last] = v;
    return true;
  }
  const getPath = path => { const seg = path.split('.'); let o = getRoot(seg[0]); for (let i = 1; i < seg.length && o !== undefined && o !== null; i++) o = o[seg[i]]; return o; };
  const F = (label, path, o = {}) => {
    const v = getPath(path); let inner;
    if (o.type === 'select') inner = `<select data-b="${path}" data-t="${o.t || ''}">${o.opts.map(([k, l]) => `<option value="${esc(k)}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else if (o.type === 'check') inner = `<input type="checkbox" data-b="${path}" data-t="bool" ${v ? 'checked' : ''}>`;
    else if (o.type === 'area') inner = `<textarea data-b="${path}">${esc(v || '')}</textarea>`;
    else inner = `<input data-b="${path}" data-t="${o.type === 'number' ? 'num' : ''}" ${o.type === 'number' ? 'type="number" step="any"' : ''} value="${esc(v === undefined ? '' : v)}" ${o.ph !== undefined ? `placeholder="${esc(o.ph)}"` : ''} ${o.list ? `list="${o.list}"` : ''}>`;
    return `<div class="fld"><label>${esc(label)}</label><div>${inner}${o.unit ? `<span class="u">${esc(o.unit)}</span>` : ''}</div></div>`;
  };
  const statusChip = s => `<span class="chip ${s}">${t('status_' + s)}</span>`;
  function bindsHtml(root, e) {
    const dl = S.series ? `<datalist id="tags">${S.series.names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>` : '';
    const rows = (e.bind || []).map((b, i) => {
      const P = `${root}.bind.${i}`; const v = curVal(b), s = Cr.statusOf(v, b); const st = S.series && b.tag ? Cr.seriesStats(S.series, b.tag) : null;
      const spark = st && S.series.n > 1 ? sparkSvg(b.tag) : '';
      return `<div class="bind"><div class="row"><input data-b="${P}.tag" list="tags" placeholder="${t('bTag')}" value="${esc(b.tag || '')}" style="flex:2"><input data-b="${P}.label" placeholder="${t('bLabel')}" value="${esc(b.label || '')}"><button class="btn icon danger" data-act="rmBind" data-i="${i}" aria-label="${t('del')}">✕</button></div>
      <div class="row"><input data-b="${P}.unit" placeholder="${t('bUnit')}" value="${esc(b.unit || '')}" style="max-width:70px"><input data-b="${P}.value" data-t="num" type="number" step="any" placeholder="${t('bManual')}" value="${esc(b.value === undefined ? '' : b.value)}"><input data-b="${P}.nominal" data-t="num" type="number" step="any" placeholder="${t('bNominal')}" value="${esc(b.nominal === undefined ? '' : b.nominal)}"><label style="white-space:nowrap"><input type="checkbox" data-b="${P}.show" data-t="bool" ${b.show === false ? '' : 'checked'}> ${t('bShow')}</label></div>
      <div class="row">${['ll', 'l', 'h', 'hh'].map(k => `<input data-b="${P}.${k}" data-t="num" type="number" step="any" placeholder="${t(k === 'h' ? 'h_' : k)}" value="${esc(b[k] === undefined ? '' : b[k])}" aria-label="${k}">`).join('')}</div>
      <div class="row" style="justify-content:space-between"><span class="lv" data-eid="${root}" data-bi="${i}" style="font:600 12px var(--mono)">${fmt(v)} ${esc(b.unit || '')}</span>${statusChip(s)}</div>${st ? `<div style="font:11px var(--mono);color:var(--ink2)">${t('stats')}: ${fmt(st.min)} / ${fmt(st.mean)} / ${fmt(st.max)}</div>` : ''}${spark}</div>`;
    }).join('');
    return dl + rows + `<button class="btn" data-act="addBind">+ ${t('addBinding')}</button>`;
  }
  function sparkSvg(tag) {
    const a = S.series.cols[tag]; if (!a) return ''; const n = a.length, W = 300, H = 44, step = Math.max(1, Math.floor(n / W)); let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < n; i += step) { const v = a[i]; if (isFinite(v)) { if (v < mn) mn = v; if (v > mx) mx = v; } } if (!isFinite(mn)) return ''; if (mx === mn) { mx += 1; mn -= 1; }
    let d = ''; for (let i = 0; i < n; i += step) { const v = a[i]; if (!isFinite(v)) continue; d += (d ? 'L' : 'M') + (i / (n - 1 || 1) * W).toFixed(1) + ' ' + (H - 4 - (v - mn) / (mx - mn) * (H - 8)).toFixed(1); }
    const x = S.idx / (n - 1 || 1) * W;
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--sel)" stroke-width="1.4" vector-effect="non-scaling-stroke"/><path d="M${x} 0V${H}" stroke="var(--crit)" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function dataStatsLive() {
    document.querySelectorAll('.lv').forEach(el => { const e = getRoot(el.dataset.eid); const b = e && (e.bind || [])[+el.dataset.bi]; if (b) el.textContent = fmt(curVal(b)) + ' ' + (b.unit || ''); });
  }
  function nodeProps() {
    const n = getRoot('n'), d = symOf(n); let h = '';
    if (d.cat === 'annot') {
      h += `<h4>${symName(d)}</h4>`;
      if (['text', 'note', 'zone'].includes(d.special)) h += F(t('label'), 'n.props.text', { type: 'area' });
      if (d.special === 'text') h += F('px', 'n.props.size', { type: 'number', ph: '13' }) + F('Bold', 'n.props.bold', { type: 'check' });
      if (['zone', 'note'].includes(d.special)) h += F(t('w'), 'n.w', { type: 'number', ph: d.w }) + F(t('h'), 'n.h', { type: 'number', ph: d.h });
      if (['titleblock', 'streamtable', 'legend'].includes(d.special)) h += `<p style="color:var(--ink2)">${t('model')} →</p><button class="btn" data-act="goModel">${t('model')}</button>`;
      return h;
    }
    h += `<h4>${esc(symName(d))} <span style="color:var(--ink2);font:11px var(--mono)">${d.k}</span></h4>`;
    h += F(t('tag'), 'n.tag') + F(t('name'), 'n.name');
    h += F(t('rot'), 'n.rot', { type: 'select', t: 'int', opts: [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']] }) + F(t('flip'), 'n.flip', { type: 'check' });
    h += F(t('w'), 'n.w', { type: 'number', ph: d.w }) + F(t('h'), 'n.h', { type: 'number', ph: d.h });
    if (d.props && d.props.length) {
      h += `<h4>${t('tech')}</h4>`;
      for (const [k, fa, en, u, ty, o] of d.props) h += ty === 'sel' ? F(LANG === 'fa' ? fa : en, 'n.props.' + k, { type: 'select', opts: [['', '—']].concat(o.map(x => [x, x])) }) : F(LANG === 'fa' ? fa : en, 'n.props.' + k, { type: ty === 'text' ? 'text' : 'number', unit: u });
    }
    h += `<h4>${t('custom')}</h4>` + (n.custom || []).map((c, i) => `<div class="row"><input data-b="n.custom.${i}.k" placeholder="${t('key')}" value="${esc(c.k)}"><input data-b="n.custom.${i}.v" placeholder="${t('value')}" value="${esc(c.v)}"><input data-b="n.custom.${i}.u" placeholder="${t('unit')}" value="${esc(c.u)}" style="max-width:60px"><button class="btn icon danger" data-act="rmCustom" data-i="${i}">✕</button></div>`).join('') + `<button class="btn" data-act="addCustom">+ ${t('addRow')}</button>`;
    h += anaSection(n, d);
    h += `<h4>${t('notes')}</h4>` + F('', 'n.notes', { type: 'area' }) + `<p style="color:var(--ink2);font-size:11px">${t('unitHint')}</p>`;
    return h;
  }
  function pipeProps() {
    const p = getRoot('p'); const a = Cr.byId(S.doc, p.a.n), b = Cr.byId(S.doc, p.b.n);
    return `<h4>${t('pipe')} <span style="color:var(--ink2);font:11px var(--mono)">${esc((a && (a.tag || a.k)) + '.' + p.a.p + ' → ' + (b && (b.tag || b.k)) + '.' + p.b.p)}</span></h4>` +
      F(t('medium_'), 'p.medium', { type: 'select', opts: Object.keys(MEDIA).map(k => [k, LANG === 'fa' ? MEDIA[k].fa : MEDIA[k].en]) }) + F(t('label'), 'p.label') + F(t('stream'), 'p.strm') +
      `<h4>${t('cond')}</h4>` + F(t('temp'), 'p.props.t', { type: 'number' }) + F(t('press'), 'p.props.p', { type: 'number' }) + F(t('flow'), 'p.props.flow', { type: 'number' }) + F(t('enth'), 'p.props.h', { type: 'number' }) + F(t('comp'), 'p.props.comp') +
      `<div class="row" style="margin-top:10px"><button class="btn" data-act="revPipe">⇄ ${t('reverse')}</button><button class="btn" data-act="resetRoute">${t('resetRoute')}</button><button class="btn danger" data-act="del">${t('del')}</button></div>`;
  }
  function multiProps() {
    const b = (a, l) => `<button class="btn" data-act="al:${a}">${t(l)}</button>`;
    return `<h4>${S.selN.size} ${t('selected')}</h4><h4>${t('align')}</h4><div class="row" style="flex-wrap:wrap">${b('left', 'left')}${b('hcenter', 'hcenter')}${b('right', 'right')}${b('top', 'top')}${b('vcenter', 'vcenter')}${b('bottom', 'bottom')}</div><h4>${t('distribute')}</h4><div class="row"><button class="btn" data-act="dist:h">${t('distH')}</button><button class="btn" data-act="dist:v">${t('distV')}</button></div>`;
  }
  function docProps() {
    return `<h4>${t('nothing')}</h4>` + F(t('docName'), 'd.name') + F(t('sheetW'), 'd.sheet.w', { type: 'number' }) + F(t('sheetH'), 'd.sheet.h', { type: 'number' }) + F(t('gridSize'), 'd.sheet.grid', { type: 'number' }) + F(t('snap'), 'd.sheet.snap', { type: 'check' }) + `<p style="color:var(--ink2)">${t('hostTip')}</p>`;
  }
  function dataTab() {
    const root = S.selN.size === 1 ? 'n' : S.selP ? 'p' : null, e = root && getRoot(root);
    let h = '';
    if (e) {
      h += `<h4>${t('bindings')}</h4>` + bindsHtml(root, e);
      const d = root === 'n' ? symOf(e) : null;
      if (d && d.inst && !(e.bind || []).length) h += `<p><button class="btn" data-act="autoBind">${t('addBinding')}: ${esc(e.tag)}</button></p>`;
    } else h += `<p style="color:var(--ink2)">${t('hostTip')}</p>`;
    if (S.series) {
      const used = new Set(); for (const x of S.doc.nodes.concat(S.doc.pipes)) for (const b of x.bind || []) if (b.tag) used.add(b.tag);
      h += `<h4>${t('data')} (${S.series.n} ${t('rows')})</h4><div style="font:11.5px var(--mono);line-height:1.8">${S.series.names.map(nm => `<span class="chip ${used.has(nm) ? 'ok' : ''}" style="margin:1px">${esc(nm)}</span>`).join(' ')}</div>`;
    }
    return h;
  }
  function modelTab() {
    S.issues = Cr.validate(S.doc, { series: S.series });
    const lv = { error: 'err', warn: 'warn', info: 'info' };
    let h = `<h4>${t('validation')} (${S.issues.length})</h4>` + (S.issues.length ? S.issues.map(i => `<div class="issue ${i.level}" data-ref="${i.ref || ''}"><b>${t(lv[i.level])}</b><span>${esc(i.msg)}</span></div>`).join('') : `<p style="color:var(--ok)">✓ ${t('noIssues')}</p>`);
    const st = Cr.streamTable(S.doc);
    h += `<h4>${t('streams')}</h4>` + (st.length ? `<table class="st"><tr><th>#</th><th>${t('medium_')}</th><th>T</th><th>P</th><th>kg/s</th></tr>${st.map(r => `<tr><td>${esc(r.no)}</td><td>${esc(MEDIA[r.medium] ? (LANG === 'fa' ? MEDIA[r.medium].fa : MEDIA[r.medium].en) : r.medium)}</td><td>${r.t === undefined ? '' : r.t}</td><td>${r.p === undefined ? '' : r.p}</td><td>${r.flow === undefined ? '' : r.flow}</td></tr>`).join('')}</table>` : '<p style="color:var(--ink2)">—</p>');
    h += `<div class="row" style="margin-top:6px"><button class="btn" data-act="addTable">+ ${t('streams')}</button><button class="btn" data-act="addLegend">+ ${t('legend')}</button><button class="btn" data-act="addTitle">+ ${t('titleBlock')}</button></div>`;
    h += `<h4>${t('titleBlock')}</h4>` + [['project', 'project'], ['drawing', 'drawing'], ['rev', 'rev'], ['date', 'date'], ['by', 'by'], ['plant', 'plant']].map(([k, l]) => F(t(l), 'd.title.' + k)).join('');
    const vs = getVers();
    h += `<h4>${t('versions')}</h4><div class="row"><input id="vnote" placeholder="${t('versionNote')}"><button class="btn" data-act="saveVer">${t('saveVersion')}</button></div>` + (vs.length ? vs.map(v => `<div class="row" style="justify-content:space-between"><span style="font:11px var(--mono)">${v.savedAt}${v.label ? ' · ' + esc(v.label) : ''}</span><button class="btn" data-act="restoreVer" data-i="${v.id}">${t('restore')}</button></div>`).join('') : `<p style="color:var(--ink2)">${t('noVersions')}</p>`);
    return h;
  }
  function panel() {
    const el = $('right'); const old = el.querySelector('.panel'); const sc = old ? old.scrollTop : 0;
    let body;
    if (S.tab === 'props') body = S.selP ? pipeProps() : S.selN.size === 1 ? nodeProps() : S.selN.size > 1 ? multiProps() : docProps();
    else if (S.tab === 'data') body = dataTab(); else body = modelTab();
    const badge = S.issues.filter(i => i.level !== 'info').length;
    el.innerHTML = `<div class="tabs" role="tablist">${[['props', 'props'], ['data', 'data'], ['model', 'model']].map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${S.tab === k}">${t(l)}${k === 'model' && badge ? ` <span class="chip warn">${badge}</span>` : ''}</button>`).join('')}</div><div class="panel">${body}</div>`;
    const np = el.querySelector('.panel'); if (np) np.scrollTop = sc; status();
  }

  // ------------------------------------------------------------------ modal + events
  function modal(html) { $('modalbox').innerHTML = html; $('modal').classList.add('open'); }
  function closeModal() { $('modal').classList.remove('open'); }
  $('modal').addEventListener('pointerdown', e => { if (e.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  function textModal(title, help, onApply) {
    modal(`<h3 style="margin-top:0">${title}</h3><p style="color:var(--ink2)">${help}</p><textarea id="mtxt" spellcheck="false"></textarea><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="mcancel">${t('cancel')}</button><button class="btn on" id="mok">${t('apply')}</button></div>`);
    $('mok').onclick = () => { if (onApply($('mtxt').value)) closeModal(); };
  }

  // ------------------------------------------------------------------ analysis via /analyze
  async function loadSchema() { if (S.schema !== undefined) return S.schema; try { S.schema = await (await fetch('/schema')).json(); } catch (e) { S.schema = null; } return S.schema; }
  const anaOf = n => (n.analysis = n.analysis || { ref: {}, stat: {}, ser: {}, opt: {} });
  function anaMissHtml(n, spec) {
    const A = anaOf(n), need = spec.required_columns || [], cok = spec.constant_ok || [], miss = need.filter(c => !(A.ser[c] || (cok.includes(c) && A.stat[c] !== undefined && A.stat[c] !== '')));
    const refMiss = (spec.reference || []).filter(f => f.required && (A.ref[f.name] === undefined) && (f.default === null || f.default === undefined)).map(f => f.name);
    return miss.length || refMiss.length ? `<p style="color:var(--warn)">${t('anaMissing')}: ${esc(miss.concat(refMiss).join(', '))}</p><p style="color:var(--ink2);font-size:11.5px">${t('anaSeriesOnly')}: ${esc(need.filter(c => !cok.includes(c)).join(', '))}</p>` : `<p style="color:var(--ok)">✓ ${t('noIssues')}</p>`;
  }
  function anaSection(n, d) {
    if (!d.unit) return '';
    const sc = S.schema; let h = `<h4>${t('anaTitle')} · ${d.unit}</h4>`;
    if (!sc || !sc[d.unit]) return h + `<p style="color:var(--ink2)">${t('anaServer')}</p>`;
    const spec = sc[d.unit], A = anaOf(n);
    const need = spec.required_columns || [];
    h += `<p style="color:var(--ink2);font-size:11.5px">${t('anaHint')}</p>`;
    h += `<div class="row"><button class="btn" data-act="anaTable">⇪ ${t('anaTable')}</button></div>`;
    const vars = (spec.variables || []).slice().sort((x, y) => (y.required ? 1 : 0) - (x.required ? 1 : 0));
    const row = v => {
      let h = '';
      const se = A.ser[v.name], st = se ? Cr.seriesStats({ cols: { x: Float64Array.from(se.v) } }, 'x') : null;
      const isNeed = need.includes(v.name);
      h += `<div class="fld"><label title="${esc(v.desc || '')}">${esc(v.name)}${isNeed ? ' *' : ''}<br><small style="color:var(--ink2)">${esc(v.desc || '')} ${v.unit ? '[' + esc(v.unit) + ']' : ''}</small></label><div>` +
        (se ? `<span class="chip ok">${se.v.length} ${t('rows')} · ${fmt(st.min)}…${fmt(st.max)}</span> <button class="btn icon danger" data-act="anaClr" data-c="${v.name}" aria-label="${t('del')}">✕</button>`
          : `<input data-ana="stat.${v.name}" type="number" step="any" placeholder="${t('anaConst')}" value="${esc(A.stat[v.name] === undefined ? '' : A.stat[v.name])}"> <button class="btn icon" data-act="anaSer" data-c="${v.name}" title="${t('anaSeries')}" aria-label="${t('anaSeries')}">≈</button>`) + `</div></div>`;
          return h;
    };
    h += vars.filter(v => need.includes(v.name)).map(row).join('');
    const opt = vars.filter(v => !need.includes(v.name));
    if (opt.length) h += `<details><summary style="cursor:pointer;margin:6px 0">${t('anaOptional')} (${opt.length})</summary>${opt.map(row).join('')}</details>`;
    h += `<h4>${t('anaRef')}</h4>` + (spec.reference || []).map(f => `<div class="fld"><label title="${esc(f.help || '')}">${esc(f.name)}${f.required ? ' *' : ''}<br><small style="color:var(--ink2)">${esc(f.help || '')}</small></label><div><input data-ana="ref.${f.name}" type="number" step="any" value="${esc(A.ref[f.name] === undefined ? (f.default === null || f.default === undefined ? '' : f.default) : A.ref[f.name])}"></div></div>`).join('');
    const lv = A.opt && A.opt.level || '';
    h += `<h4>${t('anaLevel')}</h4><div class="fld"><label>${t('anaLevel')}</label><div><select data-ana="opt.level">${[['', 'lvAll'], ['day', 'lvDay'], ['month', 'lvMonth'], ['year', 'lvYear']].map(([k, l]) => `<option value="${k}" ${lv === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></div></div>` +
      (lv ? `<div class="fld"><label title="${t('anaMinHelp')}">${t('anaMinSamples')}<br><small style="color:var(--ink2)">${t('anaMinHelp')}</small></label><div><input data-ana="opt.min_samples" type="number" min="1" step="1" value="${esc(A.opt.min_samples === undefined ? 30 : A.opt.min_samples)}"></div></div>` : '');
    h += `<div id="anamiss">${anaMissHtml(n, spec)}</div>`;
    h += `<div class="row" style="margin-top:8px"><button class="btn on" data-act="anaRun">▶ ${t('anaRun')}</button></div>`;
    if (A.last) h += `<h4>${t('anaResult')} <small style="color:var(--ink2)">${esc(A.last.at.slice(0, 16).replace('T', ' '))}</small></h4><table class="st">${A.last.rows.slice(0, 14).map(([k, v]) => `<tr><td style="font:11.5px var(--mono)">${esc(k)}</td><td>${fmt(v)}</td></tr>`).join('')}</table><div class="row"><button class="btn" data-act="anaBind">${t('anaApply')}</button></div>`;
    return h;
  }
  function anaImport(n, text, only) {
    const spec = S.schema && S.schema[symOf(n).unit]; if (!spec) return toast(t('anaServer'));
    let p; try { p = Cr.parseWide(text); } catch (e) { return toast(e.message), false; }
    const A = anaOf(n), known = new Set((spec.variables || []).map(v => v.name)); let got = [], skip = [];
    if (only) { const c = p.names[0]; A.ser[only] = { t: Array.from(p.times), v: Array.from(p.cols[c]) }; delete A.stat[only]; got.push(only); }
    else for (const c of p.names) { if (known.has(c)) { A.ser[c] = { t: Array.from(p.times), v: Array.from(p.cols[c]) }; delete A.stat[c]; got.push(c); } else skip.push(c); }
    commit(); panel(); toast(`${got.length} ✓` + (skip.length ? ` · ${t('anaIgnored')}: ${skip.join(', ')}` : '')); return got.length > 0;
  }
  function anaModal(title, help, onApply) {
    modal(`<h3 style="margin-top:0">${title}</h3><p style="color:var(--ink2)">${help}</p><input type="file" id="mfile" accept=".csv,.txt,.tsv"><textarea id="mtxt" spellcheck="false" style="margin-top:6px"></textarea><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="mcancel">${t('cancel')}</button><button class="btn on" id="mok">${t('apply')}</button></div>`);
    $('mfile').onchange = e => { const f = e.target.files[0]; if (f) { const r = new FileReader(); r.onload = () => { $('mtxt').value = r.result; }; r.readAsText(f); } };
    $('mok').onclick = () => { if (onApply($('mtxt').value)) closeModal(); };
  }
  async function anaRun() {
    const n = getRoot('n'); if (!n) return; const d = symOf(n), ut = d.unit, sc = await loadSchema(), spec = sc && sc[ut]; if (!spec) return toast(t('anaServer'));
    const A = anaOf(n), sc2 = Object.keys(A.ser), times = new Set(); sc2.forEach(c => A.ser[c].t.forEach(x => times.add(x)));
    let T = [...times].sort((a, b) => a - b); const step = Math.max(1, Math.ceil(T.length / 20000)); T = T.filter((_, i) => i % step === 0);
    const maps = {}; sc2.forEach(c => { const m = new Map(); A.ser[c].t.forEach((x, i) => m.set(x, A.ser[c].v[i])); maps[c] = m; });
    const stat = {}; for (const [k, v] of Object.entries(A.stat)) if (!A.ser[k] && v !== undefined && v !== '' && isFinite(v)) stat[k] = Number(v);
    const ref = {}; for (const f of spec.reference || []) { const v = A.ref[f.name]; if (v !== undefined && isFinite(v)) ref[f.name] = Number(v); }
    if (!T.length) T = [Date.now()];
    const lvl = (A.opt && A.opt.level) || '', opts = lvl ? { min_samples: A.opt.min_samples === undefined ? 30 : A.opt.min_samples } : {};
    const body = { unit_type: ut, reference: ref, static: stat, periods: lvl || null, options: opts, data: { columns: ['timestamp'].concat(sc2), rows: T.map(x => [new Date(x).toISOString()].concat(sc2.map(c => { const v = maps[c].get(x); return v !== undefined && isFinite(v) ? v : null; }))) } };
    modal(`<h3 style="margin-top:0">${t('anaTitle')}: ${esc(n.tag)}</h3><p>${t('anaRunning')}</p>`);
    let r; try { r = await (await fetch('/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(); } catch (e) { return modal(`<p>${esc(t('anaServer'))}</p>`); }
    if (!r.ok) return modal(`<h3 style="margin-top:0">${t('anaFail')}</h3><p style="color:var(--crit)">${esc(r.error || '')}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-act="mcancel">${t('cancel')}</button></div>`);
    if (r.mode === 'periods') return anaPeriods(n, r, lvl);
    const flat = Cr.seriesFromApi(r), warn = ((r.report && r.report.warnings) || []).map(anaWarn);
    A.last = { at: new Date().toISOString(), rows: flat.names.map(k => [k, flat.cols[k][0]]) }; commit(); panel();
    modal(`<h3 style="margin-top:0">${t('anaResult')}: ${esc(n.tag)}</h3><p>${T.length} ${t('anaRows')}</p>` + (warn.length ? `<h4>${t('anaWarn')}</h4><ul>${warn.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : '') +
      (flat.names.length ? `<table class="st">${flat.names.slice(0, 40).map(k => `<tr><td style="font:11.5px var(--mono)">${esc(k)}</td><td>${fmt(flat.cols[k][0])}</td></tr>`).join('')}</table>` : '—') +
      `<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="mcancel">${t('cancel')}</button>${flat.names.length ? `<button class="btn on" data-act="anaBind">${t('anaApply')}</button>` : ''}</div>`);
  }
  function anaWarn(w) {
    if (/^steady-state not applied/.test(w)) return t('anaWarnSteady');
    if (/no steady and valid samples/.test(w)) return t('anaWarnNone');
    return w;
  }
  const perLabel = (iso, lvl) => lvl === 'year' ? iso.slice(0, 4) : lvl === 'month' ? iso.slice(0, 7) : iso.slice(0, 10);
  function anaPeriods(n, r, lvl) {
    const rows = r.table || [], keys = [];
    for (const x of rows) for (const [k, v] of Object.entries(x)) if (typeof v === 'number' && !['n_rows', 'n_used'].includes(k) && !keys.includes(k)) keys.push(k);
    S.anaP = { rows, keys, lvl, metric: S.anaP && keys.includes(S.anaP.metric) ? S.anaP.metric : keys[0] };
    const head = `<tr><th>${t('anaPeriod')}</th><th>${t('anaUsed')}</th>${keys.slice(0, 8).map(k => `<th>${esc(k)}</th>`).join('')}<th>${t('anaNote')}</th></tr>`;
    const body = rows.map(x => `<tr><td style="white-space:nowrap">${perLabel(x.period, lvl)}</td><td>${x.n_used}/${x.n_rows}</td>${keys.slice(0, 8).map(k => `<td>${x[k] === undefined || x[k] === null ? '' : fmt(x[k])}</td>`).join('')}<td style="color:var(--warn)">${esc(anaWarn(x.note || ''))}</td></tr>`).join('');
    modal(`<h3 style="margin-top:0">${t('anaTrend')}: ${esc(n.tag)} · ${t('lv' + lvl[0].toUpperCase() + lvl.slice(1))}</h3>` +
      (keys.length ? `<div class="fld"><label>${t('anaMetric')}</label><div><select id="anametric">${keys.map(k => `<option ${k === S.anaP.metric ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></div></div><div id="anachart">${anaChart()}</div>` : `<p style="color:var(--warn)">${t('anaNoPeriods')}</p>`) +
      `<div style="overflow:auto;max-height:260px"><table class="st">${head}${body}</table></div>` +
      `<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="anaCsv">${t('anaCsv')}</button><button class="btn" data-act="mcancel">${t('cancel')}</button></div>`);
    const sel = $('anametric'); if (sel) sel.onchange = () => { S.anaP.metric = sel.value; $('anachart').innerHTML = anaChart(); };
  }
  function anaChart() {
    const P = S.anaP, k = P.metric, pts = P.rows.map((x, i) => ({ i, v: x[k], l: perLabel(x.period, P.lvl) })).filter(p => typeof p.v === 'number');
    if (!pts.length) return `<p style="color:var(--ink2)">—</p>`;
    const W = 560, H = 190, L = 56, R = 12, T = 12, B = 30; let mn = Math.min(...pts.map(p => p.v)), mx = Math.max(...pts.map(p => p.v)); if (mn === mx) { mn -= 1; mx += 1; } const pad = (mx - mn) * .08; mn -= pad; mx += pad;
    const n = Math.max(1, P.rows.length - 1), X = i => L + (W - L - R) * i / n, Y = v => T + (H - T - B) * (1 - (v - mn) / (mx - mn));
    const path = pts.map((p, j) => (j ? 'L' : 'M') + X(p.i).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join('');
    const yt = [0, 1, 2, 3, 4].map(j => mn + (mx - mn) * j / 4), step = Math.max(1, Math.ceil(P.rows.length / 8));
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;direction:ltr" role="img" aria-label="${esc(k)}">` +
      yt.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid, #8884)" stroke-width=".6"/><text x="${L - 6}" y="${Y(v) + 3}" text-anchor="end" font-size="10" fill="var(--ink2)">${fmt(v)}</text>`).join('') +
      P.rows.map((x, i) => i % step === 0 ? `<text x="${X(i)}" y="${H - 10}" text-anchor="${i === P.rows.length - 1 && i > 0 ? 'end' : 'middle'}" font-size="9.5" fill="var(--ink2)">${perLabel(x.period, P.lvl)}</text>` : '').join('') +
      `<path d="${path}" fill="none" stroke="var(--sel)" stroke-width="1.8"/>` + pts.map(p => `<circle cx="${X(p.i)}" cy="${Y(p.v)}" r="2.6" fill="var(--sel)"><title>${p.l}: ${fmt(p.v)}</title></circle>`).join('') + `</svg>`;
  }
  function anaBind() {
    const n = getRoot('n'); const A = n && n.analysis; if (!A || !A.last) return;
    const ser = S.series, N = ser ? ser.n : 1, s2 = ser ? { names: ser.names.filter(x => !x.startsWith('api.')), times: ser.times, cols: {}, n: N, skipped: ser.skipped } : { names: [], times: [Date.now()], cols: {}, n: 1, skipped: 0 };
    for (const k of s2.names) s2.cols[k] = ser.cols[k];
    for (const [k, v] of A.last.rows) { s2.names.push(k); s2.cols[k] = new Float64Array(N).fill(v); }
    commit(); setSeries(s2, true); toast(`${A.last.rows.length} ${t('anaBound')}`); closeModal();
  }
  async function analysisDialog() {
    const u = S.doc.nodes.find(n => { const d = symOf(n); return d && d.unit; }); if (!u) return toast(t('anaNoUnit'));
    await loadSchema(); S.selN = new Set([u.id]); S.selP = null; setTab('props'); draw(true); panel(); $('right').classList.add('show');
  }
  function loadTemplate(id) {
    const tp = (window.Templates ? Templates.LIST : []).find(x => x.id === id); if (!tp) return;
    const doc = tp.build(Cr, Sy); doc.name = LANG === 'fa' ? (I18n.fa[tp.name] || tp.name) : (I18n.en[tp.name] || tp.name); setDoc(doc); setSeries(null);
  }
  function act(a, el) {
    document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open'));
    if (a.startsWith('tpl:')) return loadTemplate(a.slice(4));
    if (a.startsWith('al:')) { Cr.align(selNodes(), a.slice(3)); commit(); draw(true); return; }
    if (a.startsWith('dist:')) { Cr.distribute(selNodes(), a.slice(5)); commit(); draw(true); return; }
    const r = rectOf();
    switch (a) {
      case 'open': $('filein').click(); break; case 'save': saveFile(); break; case 'svg': exportSvg(); break; case 'png': exportPng(); break; case 'print': fit(); draw(true); setTimeout(() => window.print(), 100); break;
      case 'undo': restore(S.hp - 1); break; case 'redo': restore(S.hp + 1); break; case 'copy': copySel(); break; case 'paste': pasteClip(); break; case 'dup': dupSel(); break; case 'del': deleteSel(); break; case 'all': selectAll(); break;
      case 'rotate': rotSel(90); break; case 'flip': flipSel(); break; case 'front': reorder(true); break; case 'back': reorder(false); break;
      case 'fit': fit(); draw(true); break; case 'fitSheet': fit(true); draw(true); break; case 'z100': zoomAt(r.width / 2, r.height / 2, 1 / S.view.k); break; case 'zin': zoomAt(r.width / 2, r.height / 2, 1.25); break; case 'zout': zoomAt(r.width / 2, r.height / 2, .8); break;
      case 'grid': S.show.grid = !S.show.grid; draw(true); break; case 'snap': S.doc.sheet.snap = !S.doc.sheet.snap; toast(t('snap') + ': ' + (S.doc.sheet.snap ? 'on' : 'off')); commit(); break;
      case 'mini': S.show.mini = !S.show.mini; draw(true); break; case 'flow': S.show.flow = !S.show.flow; draw(true); break;
      case 'theme': { const cur = document.documentElement.dataset.theme; const nx = cur === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = nx; LS.set('ppee.studio.theme', nx); draw(true); break; }
      case 'lang': LANG = LANG === 'fa' ? 'en' : 'fa'; LS.set('ppee.studio.lang', LANG); chrome(); draw(true); panel(); break;
      case 'togL': $('left').classList.toggle('show'); break; case 'togR': $('right').classList.toggle('show'); break;
      case 'csvFile': $('csvin').click(); break; case 'csvPaste': textModal(t('pasteCsv'), t('csvHelp'), importCsv); break; case 'apiLoad': textModal(t('loadApi'), 'POST /analyze → JSON', loadApiJson); break;
      case 'anaCsv': { const P = S.anaP; if (P) { const ks = ['period', 'n_used', 'n_rows'].concat(P.keys); download('analysis_' + P.lvl + '.csv', new Blob(['\ufeff' + ks.join(',') + '\n' + P.rows.map(x => ks.map(k => x[k] === undefined || x[k] === null ? '' : String(x[k]).includes(',') ? '"' + x[k] + '"' : x[k]).join(',')).join('\n')], { type: 'text/csv' })); } break; }
      case 'ana': analysisDialog(); break; case 'anaRun': anaRun(); break; case 'anaBind': anaBind(); break;
      case 'anaTable': { const n = getRoot('n'); if (n) anaModal(t('anaTable'), t('anaTableHelp'), x => anaImport(n, x, null)); break; }
      case 'anaSer': { const n = getRoot('n'), c = el.dataset.c; if (n) anaModal(c, t('anaSerHelp'), x => anaImport(n, x, c)); break; }
      case 'anaClr': { const n = getRoot('n'); if (n) { delete n.analysis.ser[el.dataset.c]; commit(); panel(); } break; } case 'demo': setSeries(Cr.demoSeries(S.doc, 288, 300000)); break; case 'clearData': setSeries(null); break;
      case 'play': S.playing ? (stopPlay(), dock()) : startPlay(); break;
      case 'mcancel': closeModal(); break; case 'goModel': setTab('model'); panel(); break;
      case 'addBind': { const e = getRoot(S.selP ? 'p' : 'n'); if (e) { e.bind = e.bind || []; e.bind.push({ tag: '', label: '', unit: '', show: true }); commit(); panel(); } break; }
      case 'autoBind': { const e = getRoot('n'); const d = symOf(e); e.bind = e.bind || []; e.bind.push({ tag: e.tag, label: '', unit: (d.inst && d.inst.unit) || '', show: true }); commit(); draw(true); panel(); break; }
      case 'rmBind': { const e = getRoot(S.selP ? 'p' : 'n'); if (e) { e.bind.splice(+el.dataset.i, 1); commit(); draw(true); panel(); } break; }
      case 'addCustom': { const n = getRoot('n'); n.custom = n.custom || []; n.custom.push({ k: '', v: '', u: '' }); commit(); panel(); break; }
      case 'rmCustom': { const n = getRoot('n'); n.custom.splice(+el.dataset.i, 1); commit(); panel(); break; }
      case 'revPipe': { const p = getRoot('p'); if (p) reversePipe(p); break; } case 'resetRoute': { const p = getRoot('p'); if (p) { p.pts = []; commit(); draw(true); } break; }
      case 'saveVer': { const v = $('vnote'); saveVersion(v ? v.value : ''); panel(); break; }
      case 'restoreVer': { const v = getVers().find(x => String(x.id) === el.dataset.i); if (v) { const ok = Cr.validateDoc(v.doc); if (ok.ok) setDoc(ok.doc); } break; }
      case 'addTable': placeCentre('streamtable'); break; case 'addLegend': placeCentre('legend'); break; case 'addTitle': placeCentre('titleblock'); break;
      default: break;
    }
  }
  function placeCentre(k) { const r = rectOf(); placeAt(k, (r.width / 2 - S.view.x) / S.view.k, (r.height / 2 - S.view.y) / S.view.k); }
  document.addEventListener('click', e => {
    const m = e.target.closest('[data-menu]');
    if (m) { const box = $('m_' + m.dataset.menu), was = box.classList.contains('open'); document.querySelectorAll('.menu.open').forEach(x => x.classList.remove('open')); if (!was) box.classList.add('open'); return; }
    if (!e.target.closest('.menu')) document.querySelectorAll('.menu.open').forEach(x => x.classList.remove('open'));
    const tl = e.target.closest('[data-tool]'); if (tl) { setTool(tl.dataset.tool); return; }
    const tb = e.target.closest('[data-tab]'); if (tb) { setTab(tb.dataset.tab); panel(); return; }
    const pi = e.target.closest('.pal-item'); if (pi) { setTool('select'); setArm(S.arm === pi.dataset.k ? null : pi.dataset.k); return; }
    const iss = e.target.closest('.issue'); if (iss && iss.dataset.ref) { const id = iss.dataset.ref; if (Cr.byId(S.doc, id)) { S.selN = new Set([id]); S.selP = null; } else if (Cr.pipeById(S.doc, id)) { S.selP = id; S.selN.clear(); } const g = Cr.byId(S.doc, id); if (g) { const b = Cr.bbox(g), r = rectOf(); S.view.x = r.width / 2 - (b.x + b.w / 2) * S.view.k; S.view.y = r.height / 2 - (b.y + b.h / 2) * S.view.k; } draw(true); return; }
    const a = e.target.closest('[data-act]'); if (a) act(a.dataset.act, a);
  });
  document.addEventListener('dragstart', e => { const pi = e.target.closest && e.target.closest('.pal-item'); if (pi) { e.dataTransfer.setData('text/plain', pi.dataset.k); e.dataTransfer.effectAllowed = 'copy'; } });
  $('right').addEventListener('input', e => { const an = e.target.dataset && e.target.dataset.ana; if (an) { const n = getRoot('n'); if (!n) return; const [g, ...r] = an.split('.'), key = r.join('.'), A = anaOf(n); A.opt = A.opt || {}; if (e.target.value === '') delete A[g][key]; else A[g][key] = key === 'level' ? e.target.value : Number(e.target.value); commitSoon(); return; } const b = e.target.dataset && e.target.dataset.b; if (!b) return; const ty = e.target.dataset.t; const val = ty === 'bool' ? e.target.checked : e.target.value; if (setPath(b, val, ty)) { commitSoon(); draw(); if (/\.(rot|w|h|tag|medium)$/.test(b)) status(); } });
  $('right').addEventListener('change', e => { if (e.target.dataset && e.target.dataset.ana) { commit(); if (e.target.dataset.ana === 'opt.level') { panel(); return; } const n = getRoot('n'), m = $('anamiss'); if (n && m && S.schema) m.innerHTML = anaMissHtml(n, S.schema[symOf(n).unit]); return; } const b = e.target.dataset && e.target.dataset.b; if (!b) return; if (/\.(rot|medium|flip)$/.test(b) || b.startsWith('d.sheet') || b.startsWith('d.title') || /\.bind\.\d+\.tag$/.test(b)) { commit(); draw(true); if (!/title/.test(b)) panel(); } });
  document.addEventListener('input', e => {
    if (e.target.id === 'q') { S.q = e.target.value; palette(); }
    else if (e.target.id === 'tpos') { S.idx = +e.target.value; dockTime(); draw(); if (S.tab === 'data') dataStatsLive(); }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'medsel') S.medium = e.target.value; else if (e.target.id === 'tspd') S.speed = +e.target.value;
    else if (e.target.id === 'filein' && e.target.files[0]) { openFile(e.target.files[0]); e.target.value = ''; }
    else if (e.target.id === 'csvin' && e.target.files[0]) { const r = new FileReader(); r.onload = () => importCsv(r.result); r.readAsText(e.target.files[0]); e.target.value = ''; }
  });
  window.addEventListener('resize', () => draw(true));

  // ------------------------------------------------------------------ boot
  const th = LS.get('ppee.studio.theme', ''); if (th) document.documentElement.dataset.theme = th;
  chrome(); setTool('select'); loadSchema().then(() => panel());
  if (!loadSaved()) { const first = window.Templates && Templates.LIST[0]; if (first) loadTemplate(first.id); else { setDoc(S.doc); } }
  requestAnimationFrame(() => { fit(); draw(true); panel(); });
  window.PFDStudio = { S, Cr, Sy, placeAt, connect, act, importCsv, loadApiJson, setDoc, commit, draw, fit, svgString, setTab, panel, loadTemplate, toWorld, restore };
})();

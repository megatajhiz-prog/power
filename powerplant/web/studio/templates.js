/* PFD Studio starter templates: build(Core) returns a fresh doc. Pure; works in node and browser. */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Templates = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function mk(Cr, name, title) {
    const d = Cr.newDoc(name); d.title.project = title || name; d.title.drawing = 'PFD-001'; d.title.date = new Date().toISOString().slice(0, 10); d.title.by = ''; d.title.plant = name;
    const N = (k, x, y, o) => Cr.addNode(d, k, x, y, o);
    const P = (a, ap, b, bp, medium, o) => Cr.addPipe(d, { n: a.id, p: ap }, { n: b.id, p: bp }, medium, o);
    const I = (k, host, tag, unit, label, lim, x, y) => {
      const n = N(k, x, y, { host: host ? { id: host.id } : undefined, bind: [Object.assign({ tag, label, unit, show: true }, lim || {})] }); return n;
    };
    return { d, N, P, I };
  }
  const B = (tag, unit, label, extra) => Object.assign({ tag, label, unit, show: true }, extra || {});

  function gt(Cr) {
    const { d, N, P } = mk(Cr, 'Gas turbine simple cycle', 'GT simple cycle');
    const filt = N('inlet_filter', 120, 300), g = N('gt', 340, 320), gen = N('generator', 560, 343), tr = N('transformer', 680, 320), br = N('breaker', 690, 460), gr = N('grid', 760, 560);
    const gas = N('gas_grid', 80, 120), skid = N('fuel_skid', 220, 105), st = N('stack', 440, 520);
    P(filt, 'out', g, 'air', 'air', { label: 'Air', strm: '1', props: { t: 15, p: 101.3, flow: 340 } });
    P(gas, 'out', skid, 'in', 'fuel_gas', { label: 'Fuel gas', strm: '2', props: { t: 25, p: 3000, flow: 3.1 } });
    P(skid, 'out', g, 'fuel', 'fuel_gas', { strm: '3', props: { t: 25, p: 2800, flow: 3.1 } });
    P(g, 'exh', st, 'in', 'flue_gas', { label: 'Exhaust', strm: '4', props: { t: 540, p: 102, flow: 343.1 } });
    P(g, 'sh', gen, 'sh', 'shaft');
    P(gen, 'out', tr, 'lv', 'electric');
    P(tr, 'hv', br, 'in', 'electric');
    const mt = N('meter_kwh', 740, 500, { bind: [B('e_kwh', 'kWh', 'Energy')] });
    P(br, 'out', mt, 'in', 'electric'); P(mt, 'out', gr, 'in', 'electric');
    g.name = 'Gas turbine'; g.props = { p_el: 50000 }; g.bind = [B('p_el_kw', 'kW', 'Power', { nominal: 50000, h: 52000, hh: 54000 }), B('p_comp_out_kpa', 'kPa', 'Comp. out P', { nominal: 1500, show: false }), B('t_comp_out_c', '°C', 'Comp. out T', { nominal: 420, show: false })];
    filt.bind = [B('p_amb_kpa', 'kPa', 'Ambient P', { nominal: 101.3, show: false })];
    const it = (k, host, x, y, b) => N(k, x, y, { host: host, bind: [b] });
    const pp = i => ({ type: 'pipe', id: d.pipes[i].id });
    it('i_tt', pp(0), 200, 250, B('t_amb_c', '°C', 'Ambient T', { nominal: 15, h: 45, hh: 50 }));
    it('i_ft', pp(2), 300, 190, B('fuel_flow_kg_s', 'kg/s', 'Fuel flow', { nominal: 3.1, h: 3.6, hh: 4 }));
    it('i_tt', pp(3), 470, 440, B('exh_t_c', '°C', 'Exhaust T', { nominal: 540, h: 600, hh: 640 }));
    it('i_at_cond', pp(3), 380, 560, B('o2_stack_pct', '%', 'O₂ stack', { nominal: 13.5, l: 11, ll: 9 }));
    it('i_at_cond', pp(3), 560, 590, B('nox_ppm', 'ppm', 'NOx', { nominal: 15, h: 25, hh: 40 }));
    d.sheet.w = 1300; d.sheet.h = 780;
    N('titleblock', 900, 650); N('legend', 1060, 360); N('streamtable', 700, 100);
    return d;
  }
  function cc(Cr) {
    const { d, N, P } = mk(Cr, 'Combined cycle 1×1', 'Combined cycle 1×1');
    const filt = N('inlet_filter', 80, 300), g = N('gt', 280, 320), gen = N('generator', 500, 343), stk = N('stack', 1000, 400);
    const hr = N('hrsg', 560, 400), stt = N('st', 780, 160), gen2 = N('generator', 940, 183), cnd = N('condenser', 780, 300), pm = N('pump_cent', 700, 620), ct = N('cooling_tower', 960, 560), cwp = N('pump_cent', 740, 760);
    const gas = N('gas_grid', 60, 120), bus = N('busbar', 1060, 100), tr = N('transformer', 1190, 180), gr = N('grid', 1180, 330);
    N('cc_block', 60, 560);
    P(gen, 'out', bus, 't1', 'electric'); P(gen2, 'out', bus, 't3', 'electric'); P(bus, 'b1', tr, 'hv', 'electric'); P(tr, 'lv', gr, 'in', 'electric');
    P(filt, 'out', g, 'air', 'air', { strm: '1', props: { t: 15, flow: 340 } });
    P(gas, 'out', g, 'fuel', 'fuel_gas', { strm: '2', props: { flow: 3.1 } });
    P(g, 'sh', gen, 'sh', 'shaft');
    P(g, 'exh', hr, 'gin', 'flue_gas', { label: 'Exhaust', strm: '3', props: { t: 600, flow: 343.1 } });
    P(hr, 'gout', stk, 'in', 'flue_gas', { strm: '4', props: { t: 95, flow: 343.1 } });
    P(hr, 'hp', stt, 'in', 'steam_hp', { label: 'HP steam', strm: '5', props: { t: 540, p: 9000, flow: 45 } });
    P(stt, 'sh', gen2, 'sh', 'shaft');
    P(stt, 'exh', cnd, 'steam', 'steam_lp', { strm: '6', props: { flow: 45 } });
    P(cnd, 'cond', pm, 'in', 'condensate', { strm: '7', props: { flow: 45 } });
    P(pm, 'out', hr, 'fw', 'feedwater', { strm: '8', props: { flow: 45 } });
    P(ct, 'cold', cwp, 'in', 'cooling_water', { strm: '9', props: { flow: 1500 } });
    P(cwp, 'out', cnd, 'cwin', 'cooling_water', { strm: '10', props: { flow: 1500 } });
    P(cnd, 'cwout', ct, 'hot', 'cooling_water', { strm: '11', props: { flow: 1500 } });
    d.nodes.find(n => n.k === 'gt').bind = [B('p_gt_kw', 'kW', 'GT power', { nominal: 50000 })];
    d.nodes.find(n => n.k === 'st').bind = [B('p_st_kw', 'kW', 'ST power', { nominal: 20000 })];
    N('i_tt', 420, 470, { host: { type: 'pipe', id: d.pipes[3].id }, bind: [B('exh_t_c', '°C', 'Exhaust T', { nominal: 600, h: 650 })] });
    d.sheet.w = 1800; d.sheet.h = 1000;
    N('titleblock', 1400, 880); N('legend', 1520, 100); N('streamtable', 1180, 520);
    return d;
  }
  function pv(Cr) {
    const { d, N, P } = mk(Cr, 'PV plant', 'Solar PV plant');
    const arr = [0, 1, 2].map(i => N('pv_array', 100 + i * 170, 120)), cmb = N('combiner', 250, 300), inv = N('inverter', 400, 420), tr = N('transformer', 560, 400), gr = N('grid', 700, 560);
    arr.forEach((a, i) => P(a, 'dc', cmb, i === 0 ? 'i1' : 'i2', 'electric', { props: { } }));
    P(cmb, 'out', inv, 'dc', 'electric'); P(inv, 'ac', tr, 'lv', 'electric'); P(tr, 'hv', gr, 'in', 'electric');
    arr[0].bind = [B('poa_wm2', 'W/m²', 'Irradiance (POA)')]; inv.bind = [B('p_ac_kw', 'kW', 'AC power', { h: 5000 })];
    N('i_tt', 100, 260, { host: { type: 'node', id: arr[0].id }, bind: [B('t_module_c', '°C', 'Module T', { h: 70 })] });
    d.sheet.w = 1100; d.sheet.h = 720;
    N('titleblock', 700, 600); N('legend', 850, 120);
    return d;
  }
  function water(Cr) {
    const { d, N, P } = mk(Cr, 'Water and effluent', 'Water and effluent');
    const intake = N('intake', 80, 200), clar = N('clarifier', 260, 200), flt = N('filter_media', 460, 180), ro = N('ro_unit', 620, 200), tk = N('tank_roof', 880, 160);
    const ww = N('wwtp', 620, 480), neu = N('neutral_pit', 860, 480), dis = N('discharge', 1080, 480);
    P(intake, 'out', clar, 'in', 'raw_water', { strm: '1', props: { flow: 55 } });
    P(clar, 'out', flt, 'in', 'raw_water', { strm: '2', props: { flow: 55 } });
    P(flt, 'out', ro, 'feed', 'raw_water', { strm: '3', props: { flow: 55 } });
    P(ro, 'perm', tk, 'l', 'demin_water', { strm: '4', props: { flow: 36 } });
    P(ro, 'rej', ww, 'in', 'waste_water', { strm: '5', props: { flow: 19 } });
    P(ww, 'out', neu, 'in', 'waste_water', { strm: '6', props: { flow: 19 } });
    P(neu, 'out', dis, 'in', 'waste_water', { strm: '7', props: { flow: 19 } });
    dis.bind = [B('eff_ph', 'pH', 'Effluent pH', { l: 6.5, h: 8.5 })];
    d.sheet.w = 1400; d.sheet.h = 760;
    N('titleblock', 1000, 640); N('legend', 1140, 100);
    return d;
  }
  function empty(Cr) { const d = Cr.newDoc('New PFD'); d.title.date = new Date().toISOString().slice(0, 10); return d; }
  const LIST = [
    { id: 'gt', name: 'tplGt', build: gt }, { id: 'cc', name: 'tplCc', build: cc }, { id: 'pv', name: 'tplPv', build: pv },
    { id: 'water', name: 'tplWater', build: water }, { id: 'empty', name: 'tplEmpty', build: empty }
  ];
  return { LIST };
});

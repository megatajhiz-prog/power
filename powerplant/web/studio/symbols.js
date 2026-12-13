/* PFD Studio equipment bank: pure data (drawing strings in local coordinates 0..w, 0..h). Works in the browser (global Symbols) and in node. */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Symbols = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const A = 'air', FG = 'fuel_gas', FL = 'flue_gas', SH = 'steam_hp', SM = 'steam_mp', SL = 'steam_lp', CD = 'condensate', FW = 'feedwater', CW = 'cooling_water', RW = 'raw_water', DM = 'demin_water', WW = 'waste_water',
    SG = 'sludge', OL = 'oil', CH = 'chemical', CA = 'compressed_air', H2 = 'hydrogen', EL = 'electric', SI = 'signal', SF = 'shaft', ANY = '*';
  const STEAM = [SH, SM, SL], WAT = [FW, CD, CW, RW, DM, WW];

  // ---- tiny SVG builders (class: default = filled+stroked; n = no fill; k = solid ink; t = text; a = accent fill; d = dashed; th = thick)
  const q = c => (c ? ` class="${c}"` : '');
  const R = (x, y, w, h, rx, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx || 0}"${q(c)}/>`;
  const C = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}"${q(c)}/>`;
  const E = (x, y, rx, ry, c) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"${q(c)}/>`;
  const P = (d, c) => `<path d="${d}"${q(c)}/>`;
  const L = (x1, y1, x2, y2, c) => `<path d="M${x1} ${y1}L${x2} ${y2}" class="n${c ? ' ' + c : ''}"/>`;
  const G = pts => `<polygon points="${pts.map(p => p.join(',')).join(' ')}"/>`;
  const T = (x, y, s, sz, c) => `<text x="${x}" y="${y}" class="t${c ? ' ' + c : ''}" font-size="${sz || 11}" text-anchor="middle" dominant-baseline="central">${s}</text>`;
  const pt = (id, x, y, dir, media, o) => Object.assign({ id, x, y, dir, media: media || [ANY] }, o || {});
  const M = (...a) => [].concat(...a);

  // ---- technical-data field families: [key, faLabel, enLabel, unit, type, options]
  const f = (k, fa, en, u, t, o) => [k, fa, en, u || '', t || 'num', o];
  const COMMON = [f('manufacturer', 'سازنده', 'Manufacturer', '', 'text'), f('model', 'مدل', 'Model', '', 'text'), f('serial', 'شمارهٔ سریال', 'Serial no.', '', 'text'), f('year', 'سال ساخت', 'Year built', '', 'num'),
    f('design_p_bar', 'فشار طراحی', 'Design pressure', 'bar'), f('design_t_c', 'دمای طراحی', 'Design temperature', '°C'), f('material', 'جنس', 'Material', '', 'text'), f('mass_kg', 'جرم', 'Mass', 'kg')];
  const FAM = {
    drv: [f('rated_power_kw', 'توان نامی', 'Rated power', 'kW'), f('iso_power_kw', 'توان ISO', 'ISO power', 'kW'), f('heat_rate_kj_kwh', 'نرخ حرارتی', 'Heat rate', 'kJ/kWh'), f('eff_pct', 'بازده', 'Efficiency', '%'), f('speed_rpm', 'دور', 'Speed', 'rpm'),
      f('inlet_t_c', 'دمای ورودی', 'Inlet temperature', '°C'), f('exhaust_t_c', 'دمای خروجی', 'Exhaust temperature', '°C'), f('pressure_ratio', 'نسبت فشار', 'Pressure ratio', '-')],
    steam: [f('rated_power_kw', 'توان نامی', 'Rated power', 'kW'), f('inlet_p_bar', 'فشار ورودی', 'Inlet pressure', 'bar'), f('inlet_t_c', 'دمای ورودی', 'Inlet temperature', '°C'), f('exhaust_p_kpa', 'فشار خروجی', 'Exhaust pressure', 'kPa'),
      f('steam_flow_t_h', 'دبی بخار', 'Steam flow', 't/h'), f('eff_is_pct', 'بازده ایزنتروپیک', 'Isentropic efficiency', '%'), f('speed_rpm', 'دور', 'Speed', 'rpm')],
    engine: [f('rated_power_kw', 'توان نامی', 'Rated power', 'kW'), f('speed_rpm', 'دور', 'Speed', 'rpm'), f('sfc_g_kwh', 'مصرف ویژه سوخت', 'Specific fuel consumption', 'g/kWh'), f('eff_pct', 'بازده', 'Efficiency', '%'), f('cylinders', 'تعداد سیلندر', 'Cylinders', '-'),
      f('exhaust_t_c', 'دمای اگزوز', 'Exhaust temperature', '°C'), f('fuel', 'سوخت', 'Fuel', '', 'sel', ['diesel', 'natural gas', 'HFO', 'biogas', 'dual fuel'])],
    comp: [f('flow_kg_s', 'دبی جرمی', 'Mass flow', 'kg/s'), f('p_in_bar', 'فشار ورودی', 'Suction pressure', 'bar'), f('p_out_bar', 'فشار خروجی', 'Discharge pressure', 'bar'), f('eff_is_pct', 'بازده ایزنتروپیک', 'Isentropic efficiency', '%'),
      f('power_kw', 'توان محور', 'Shaft power', 'kW'), f('speed_rpm', 'دور', 'Speed', 'rpm')],
    pump: [f('flow_m3_h', 'دبی', 'Flow', 'm³/h'), f('head_m', 'هد', 'Head', 'm'), f('power_kw', 'توان محور', 'Shaft power', 'kW'), f('eff_pct', 'بازده', 'Efficiency', '%'), f('npsh_m', 'NPSH لازم', 'NPSH required', 'm'),
      f('speed_rpm', 'دور', 'Speed', 'rpm'), f('drive', 'محرک', 'Drive', '', 'sel', ['motor', 'VFD motor', 'steam turbine', 'diesel'])],
    fan: [f('flow_m3_h', 'دبی', 'Flow', 'm³/h'), f('dp_pa', 'افزایش فشار', 'Pressure rise', 'Pa'), f('power_kw', 'توان محور', 'Shaft power', 'kW'), f('eff_pct', 'بازده', 'Efficiency', '%')],
    elm: [f('rated_kw', 'توان نامی', 'Rated power', 'kW'), f('rated_kva', 'ظرفیت', 'Rated apparent power', 'kVA'), f('voltage_kv', 'ولتاژ', 'Voltage', 'kV'), f('pf', 'ضریب توان', 'Power factor', '-'), f('eff_pct', 'بازده', 'Efficiency', '%'),
      f('speed_rpm', 'دور', 'Speed', 'rpm'), f('freq_hz', 'فرکانس', 'Frequency', 'Hz')],
    hx: [f('duty_kw', 'بار حرارتی', 'Duty', 'kW'), f('area_m2', 'سطح', 'Area', 'm²'), f('u_w_m2k', 'ضریب انتقال', 'U', 'W/m²K'), f('hot_in_c', 'دمای ورودی سرد', 'Hot in', '°C'), f('hot_out_c', 'دمای خروجی گرم', 'Hot out', '°C'),
      f('cold_in_c', 'ورودی سرد', 'Cold in', '°C'), f('cold_out_c', 'خروجی سرد', 'Cold out', '°C'), f('dp_hot_kpa', 'افت فشار طرف گرم', 'ΔP hot side', 'kPa'), f('dp_cold_kpa', 'افت فشار طرف سرد', 'ΔP cold side', 'kPa'), f('fouling', 'ضریب رسوب', 'Fouling factor', 'm²K/W')],
    boiler: [f('steam_t_h', 'ظرفیت بخار', 'Steam capacity', 't/h'), f('steam_p_bar', 'فشار بخار', 'Steam pressure', 'bar'), f('steam_t_c', 'دمای بخار', 'Steam temperature', '°C'), f('fw_t_c', 'دمای آب تغذیه', 'Feedwater temperature', '°C'),
      f('eff_pct', 'بازده', 'Efficiency', '%'), f('fuel', 'سوخت', 'Fuel', '', 'sel', ['natural gas', 'fuel oil', 'coal', 'biomass', 'dual']), f('stack_t_c', 'دمای دودکش', 'Stack temperature', '°C'), f('o2_pct', 'اکسیژن دود', 'Flue O₂', '%')],
    hrsg: [f('duty_kw', 'بار حرارتی', 'Duty', 'kW'), f('hp_p_bar', 'فشار HP', 'HP pressure', 'bar'), f('hp_t_c', 'دمای HP', 'HP temperature', '°C'), f('lp_p_bar', 'فشار LP', 'LP pressure', 'bar'), f('stack_t_c', 'دمای دودکش', 'Stack temperature', '°C'),
      f('pinch_k', 'پینچ', 'Pinch', 'K'), f('approach_k', 'اپروچ', 'Approach', 'K'), f('gas_dp_kpa', 'افت فشار گاز', 'Gas ΔP', 'kPa')],
    cond: [f('duty_kw', 'بار حرارتی', 'Duty', 'kW'), f('p_abs_kpa', 'فشار مطلق', 'Absolute pressure', 'kPa'), f('cw_flow_m3_h', 'دبی آب خنک', 'CW flow', 'm³/h'), f('cw_in_c', 'ورودی آب خنک', 'CW in', '°C'), f('cw_out_c', 'خروجی آب خنک', 'CW out', '°C'),
      f('ttd_k', 'TTD', 'TTD', 'K'), f('area_m2', 'سطح', 'Area', 'm²'), f('cleanliness', 'پاکیزگی', 'Cleanliness', '-')],
    ct: [f('duty_kw', 'بار حرارتی', 'Duty', 'kW'), f('water_flow_m3_h', 'دبی آب', 'Water flow', 'm³/h'), f('range_k', 'رنج', 'Range', 'K'), f('approach_k', 'اپروچ', 'Approach', 'K'), f('wet_bulb_c', 'دمای تر طراحی', 'Design wet bulb', '°C'),
      f('cycles', 'چرخهٔ تغلیظ', 'Cycles of concentration', '-'), f('fan_kw', 'توان فن', 'Fan power', 'kW'), f('evap_m3_h', 'تبخیر', 'Evaporation', 'm³/h'), f('drift_pct', 'دریفت', 'Drift', '%')],
    vessel: [f('volume_m3', 'حجم', 'Volume', 'm³'), f('diameter_m', 'قطر', 'Diameter', 'm'), f('length_m', 'طول / ارتفاع', 'Length / height', 'm'), f('operating_p_bar', 'فشار کاری', 'Operating pressure', 'bar'), f('operating_t_c', 'دمای کاری', 'Operating temperature', '°C'), f('level_pct', 'تراز', 'Level', '%')],
    tank: [f('volume_m3', 'حجم', 'Volume', 'm³'), f('diameter_m', 'قطر', 'Diameter', 'm'), f('height_m', 'ارتفاع', 'Height', 'm'), f('content', 'محتوا', 'Content', '', 'text'), f('level_pct', 'تراز', 'Level', '%')],
    valve: [f('dn_mm', 'قطر اسمی', 'Nominal size', 'mm'), f('cv', 'Cv', 'Cv', ''), f('rating', 'کلاس', 'Pressure class', '', 'text'), f('fail', 'وضعیت خطا', 'Fail position', '', 'sel', ['open', 'closed', 'last']), f('actuator', 'عملگر', 'Actuator', '', 'sel', ['manual', 'pneumatic', 'electric', 'hydraulic', 'self-acting'])],
    inst: [f('range_lo', 'حداقل بازه', 'Range low', ''), f('range_hi', 'حداکثر بازه', 'Range high', ''), f('unit', 'یکا', 'Unit', '', 'text'), f('accuracy_pct', 'دقت', 'Accuracy', '%'), f('signal', 'سیگنال', 'Signal', '', 'sel', ['4-20 mA', 'HART', 'Modbus', 'Profibus', 'Foundation Fieldbus', 'OPC UA', 'pulse']),
      f('calibrated', 'تاریخ کالیبراسیون', 'Calibration date', '', 'text')],
    elec: [f('rated_kva', 'ظرفیت', 'Rated power', 'kVA'), f('hv_kv', 'ولتاژ بالا', 'HV', 'kV'), f('lv_kv', 'ولتاژ پایین', 'LV', 'kV'), f('impedance_pct', 'امپدانس', 'Impedance', '%'), f('vector_group', 'گروه برداری', 'Vector group', '', 'text'), f('loss_kw', 'تلفات', 'Losses', 'kW')],
    sw: [f('voltage_kv', 'ولتاژ', 'Voltage', 'kV'), f('current_a', 'جریان نامی', 'Rated current', 'A'), f('breaking_ka', 'ظرفیت قطع', 'Breaking capacity', 'kA')],
    pv: [f('kwp', 'توان پیک', 'Peak power', 'kWp'), f('modules', 'تعداد ماژول', 'Modules', '-'), f('tilt_deg', 'شیب', 'Tilt', '°'), f('azimuth_deg', 'آزیموت', 'Azimuth', '°'), f('eff_pct', 'بازده ماژول', 'Module efficiency', '%'), f('temp_coeff', 'ضریب دمایی', 'Temperature coefficient', '%/K'), f('degradation_pct_yr', 'افت سالانه', 'Degradation', '%/yr')],
    inv: [f('kw_ac', 'توان AC', 'AC power', 'kW'), f('kw_dc', 'توان DC', 'DC power', 'kW'), f('eff_pct', 'بازده', 'Efficiency', '%'), f('mppt', 'تعداد MPPT', 'MPPT inputs', '-')],
    bess: [f('kwh', 'ظرفیت', 'Capacity', 'kWh'), f('kw', 'توان', 'Power', 'kW'), f('rt_eff_pct', 'بازده رفت‌وبرگشت', 'Round-trip efficiency', '%'), f('chemistry', 'شیمی', 'Chemistry', '', 'sel', ['LFP', 'NMC', 'lead-acid', 'flow', 'sodium-ion'])],
    wt: [f('capacity_m3_h', 'ظرفیت', 'Capacity', 'm³/h'), f('recovery_pct', 'بازیافت', 'Recovery', '%'), f('power_kw', 'توان', 'Power', 'kW'), f('chemicals', 'مواد شیمیایی', 'Chemicals', '', 'text'), f('removal_pct', 'حذف', 'Removal', '%')],
    stack: [f('height_m', 'ارتفاع', 'Height', 'm'), f('diameter_m', 'قطر', 'Diameter', 'm'), f('flow_nm3_h', 'دبی گاز', 'Gas flow', 'Nm³/h'), f('temp_c', 'دما', 'Gas temperature', '°C'), f('cems', 'CEMS', 'CEMS', '', 'sel', ['no', 'yes'])],
    gen: [f('note', 'یادداشت', 'Note', '', 'text')],
    comb: [f('duty_kw', 'بار حرارتی', 'Heat input', 'kW'), f('dp_kpa', 'افت فشار', 'Pressure drop', 'kPa'), f('nox_ppm', 'NOx طراحی', 'Design NOx', 'ppm'), f('eff_pct', 'بازده', 'Efficiency', '%')],
    filter: [f('flow_m3_h', 'دبی', 'Flow', 'm³/h'), f('dp_pa', 'افت فشار', 'Pressure drop', 'Pa'), f('efficiency_pct', 'راندمان', 'Removal efficiency', '%'), f('class', 'کلاس', 'Filter class', '', 'text')],
  };
  const CAT = [['pm', 'محرک‌ها و ژنراتورها', 'Prime movers & drivers'], ['cp', 'کمپرسور، پمپ و فن', 'Compressors, pumps & fans'], ['hx', 'مبدل و بویلر', 'Heat exchange & steam'], ['cb', 'احتراق و دودکش', 'Combustion & flue gas'],
    ['ve', 'مخزن و ظرف', 'Vessels & tanks'], ['wt', 'آب و پساب', 'Water & effluent'], ['vl', 'شیر و اجزای خط', 'Valves & in-line'], ['el', 'برق', 'Electrical'], ['so', 'خورشیدی و ذخیره', 'Solar & storage'],
    ['inst', 'ابزار دقیق و میتر', 'Instruments & meters'], ['bd', 'مرز و اتصال', 'Boundaries & connectors'], ['annot', 'یادداشت و جدول', 'Annotation']];

  const LIST = [];
  function def(o) { o.props = M(o.fam ? FAM[o.fam] : [], COMMON); LIST.push(o); return o; }
  const D = (k, cat, fa, en, w, h, svg, ports, o) => def(Object.assign({ k, cat, fa, en, w, h, svg, ports }, o || {}));

  // =============================================================== prime movers & drivers
  const turb = (lab, ex) => `${L(6, 45, 134, 45, 'th')}${P('M6 30L134 6V84L6 60Z')}${T(76, 48, lab, 13)}${ex ? L(70, 0, 70, 18) : ''}${L(120, 81, 120, 90)}${L(0, 45, 6, 45)}${L(134, 45, 140, 45, 'th')}`;
  const turbPorts = (sm, ex) => [pt('in', 0, 45, 'W', sm, { req: 1, label: 'inlet' }), pt('ext', 70, 0, 'N', sm, { label: 'extraction' }), pt('exh', 120, 90, 'S', ex || sm, { req: 1, label: 'exhaust' }), pt('sh', 140, 45, 'E', [SF], { label: 'shaft' })];
  D('gt', 'pm', 'توربین گاز', 'Gas turbine', 170, 96,
    `${L(6, 48, 164, 48, 'th')}${G([[6, 22], [66, 38], [66, 58], [6, 74]])}${R(66, 34, 38, 28, 6)}${G([[104, 38], [164, 22], [164, 74], [104, 58]])}${L(85, 0, 85, 34)}${L(148, 66, 148, 96)}${L(0, 48, 6, 48)}${L(164, 48, 170, 48, 'th')}${T(85, 48, 'GT', 12)}${P('M80 70q5-8 5 0t5 0', 'n a')}`,
    [pt('air', 0, 48, 'W', [A], { req: 1, label: 'air inlet' }), pt('fuel', 85, 0, 'N', [FG, OL], { req: 1, label: 'fuel' }), pt('exh', 148, 96, 'S', [FL], { req: 1, label: 'exhaust' }), pt('sh', 170, 48, 'E', [SF], { label: 'shaft' })],
    { fam: 'drv', tag: 'GT', bal: 'all', unit: 'GT' });
  D('gt_comp', 'pm', 'کمپرسور محوری توربین', 'GT axial compressor', 80, 70, `${G([[4, 6], [76, 22], [76, 48], [4, 64]])}${L(0, 35, 4, 35)}${L(76, 35, 80, 35)}${L(40, 64, 40, 70)}${T(40, 35, 'AC', 11)}`,
    [pt('in', 0, 35, 'W', [A], { req: 1 }), pt('out', 80, 35, 'E', [A], { req: 1 }), pt('sh', 40, 70, 'S', [SF])], { fam: 'comp', tag: 'K', bal: 'all' });
  D('gt_turb', 'pm', 'بخش توربین گاز', 'GT turbine section', 80, 70, `${G([[4, 22], [76, 6], [76, 64], [4, 48]])}${L(0, 35, 4, 35)}${L(76, 35, 80, 35)}${L(60, 60, 60, 70)}${T(40, 35, 'T', 12)}`,
    [pt('in', 0, 35, 'W', [FL], { req: 1 }), pt('out', 80, 35, 'E', [FL], { req: 1 }), pt('sh', 60, 70, 'S', [SF])], { fam: 'drv', tag: 'GT', bal: 'all' });
  D('combustor', 'cb', 'محفظهٔ احتراق', 'Combustor', 80, 54, `${R(8, 8, 64, 38, 14)}${P('M30 36q4-10 10-2t10-8', 'n a')}${L(0, 27, 8, 27)}${L(72, 27, 80, 27)}${L(40, 0, 40, 8)}`,
    [pt('air', 0, 27, 'W', [A], { req: 1 }), pt('out', 80, 27, 'E', [FL], { req: 1 }), pt('fuel', 40, 0, 'N', [FG, OL], { req: 1 })], { fam: 'comb', tag: 'CB', bal: 'all' });
  D('st', 'pm', 'توربین بخار', 'Steam turbine', 140, 90, turb('ST', 1), turbPorts(STEAM, [SL, CD]), { fam: 'steam', tag: 'ST', bal: 'all', unit: 'ST' });
  D('st_hp', 'pm', 'توربین بخار فشار بالا', 'HP steam turbine', 140, 90, turb('HP', 1), turbPorts(STEAM), { fam: 'steam', tag: 'ST', bal: 'all' });
  D('st_ip', 'pm', 'توربین بخار فشار متوسط', 'IP steam turbine', 140, 90, turb('IP', 1), turbPorts(STEAM), { fam: 'steam', tag: 'ST', bal: 'all' });
  D('st_lp', 'pm', 'توربین بخار فشار ضعیف', 'LP steam turbine', 140, 90, turb('LP', 1), turbPorts(STEAM, [SL, CD]), { fam: 'steam', tag: 'ST', bal: 'all' });
  D('st_back', 'pm', 'توربین بخار پس‌فشار', 'Back-pressure steam turbine', 140, 90, turb('BP', 0), turbPorts(STEAM), { fam: 'steam', tag: 'ST', bal: 'all' });
  D('gas_exp', 'pm', 'انبساط‌دهندهٔ گاز', 'Gas expander', 140, 90, turb('GE', 0), turbPorts([FG, A, FL, ANY]), { fam: 'steam', tag: 'GE', bal: 'all', unit: 'GE' });
  D('steam_exp', 'pm', 'انبساط‌دهندهٔ بخار', 'Steam expander', 140, 90, turb('SE', 0), turbPorts(STEAM), { fam: 'steam', tag: 'SE', bal: 'all', unit: 'SE' });
  D('orc_turb', 'pm', 'توربین ORC', 'ORC expander', 140, 90, turb('ORC', 0), turbPorts([ANY]), { fam: 'steam', tag: 'ORC', bal: 'all' });
  const eng = lab => `${R(10, 34, 78, 46, 4)}${R(18, 14, 14, 20)}${R(40, 14, 14, 20)}${R(62, 14, 14, 20)}${C(104, 57, 16)}${L(0, 30, 10, 30)}${L(0, 60, 10, 60)}${L(70, 0, 70, 14)}${L(36, 80, 36, 90)}${L(120, 57, 124, 57, 'th')}${T(48, 58, lab, 13)}`;
  const engPorts = [pt('fuel', 0, 30, 'W', [FG, OL], { req: 1, label: 'fuel' }), pt('air', 0, 60, 'W', [A], { req: 1, label: 'air' }), pt('exh', 70, 0, 'N', [FL], { req: 1, label: 'exhaust' }), pt('cw', 36, 90, 'S', [CW, WAT], { label: 'jacket water' }), pt('sh', 124, 57, 'E', [SF])];
  D('diesel_engine', 'pm', 'موتور دیزل', 'Diesel engine', 126, 90, eng('DE'), engPorts, { fam: 'engine', tag: 'DE', bal: 'all', unit: 'DG' });
  D('gas_engine', 'pm', 'موتور گازسوز', 'Gas engine', 126, 90, eng('GAS'), engPorts, { fam: 'engine', tag: 'GEN', bal: 'all' });
  D('motor', 'pm', 'الکتروموتور', 'Electric motor', 44, 44, `${C(22, 22, 20)}${T(22, 23, 'M', 15)}${L(22, 0, 22, 2)}${L(0, 22, 2, 22, 'th')}${L(42, 22, 44, 22, 'th')}`,
    [pt('e', 22, 0, 'N', [EL], { req: 1 }), pt('sh', 44, 22, 'E', [SF]), pt('sh2', 0, 22, 'W', [SF])], { fam: 'elm', tag: 'M' });
  D('generator', 'pm', 'ژنراتور', 'Generator', 44, 44, `${C(22, 22, 20)}${T(22, 23, 'G', 15)}${L(0, 22, 2, 22, 'th')}${L(42, 22, 44, 22, 'th')}${L(22, 42, 22, 44)}`,
    [pt('sh', 0, 22, 'W', [SF]), pt('sh2', 44, 22, 'E', [SF]), pt('out', 22, 44, 'S', [EL], { req: 1 })], { fam: 'elm', tag: 'G' });
  D('gearbox', 'pm', 'گیربکس', 'Gearbox', 46, 34, `${R(6, 4, 34, 26, 3)}${P('M12 4v-3m6 3v-3m6 3v-3M12 30v3m6-3v3m6-3v3', 'n')}${L(0, 17, 6, 17, 'th')}${L(40, 17, 46, 17, 'th')}${T(23, 17, 'GB', 10)}`, [pt('in', 0, 17, 'W', [SF]), pt('out', 46, 17, 'E', [SF])], { tag: 'GB', inline: 1, inlet: 'in', outlet: 'out' });
  D('coupling', 'pm', 'کوپلینگ / کلاچ', 'Coupling / clutch', 30, 20, `${R(6, 4, 8, 12)}${R(16, 4, 8, 12)}${L(0, 10, 6, 10, 'th')}${L(24, 10, 30, 10, 'th')}`, [pt('in', 0, 10, 'W', [SF]), pt('out', 30, 10, 'E', [SF])], { tag: 'CPL', inline: 1 });
  D('vfd', 'pm', 'درایو دور متغیر', 'Variable-speed drive', 46, 36, `${R(4, 4, 38, 28, 3)}${P('M10 22q4-10 8 0t8 0t8 0', 'n')}${T(23, 11, 'VFD', 8)}${L(23, 0, 23, 4)}${L(23, 32, 23, 36)}`, [pt('in', 23, 0, 'N', [EL], { req: 1 }), pt('out', 23, 36, 'S', [EL], { req: 1 })], { tag: 'VFD' });

  // =============================================================== compressors, pumps, fans
  const cport = [pt('in', 0, 35, 'W', [ANY], { req: 1 }), pt('out', 110, 35, 'E', [ANY], { req: 1 }), pt('sh', 55, 70, 'S', [SF])];
  D('comp_axial', 'cp', 'کمپرسور محوری', 'Axial compressor', 110, 70, `${G([[8, 6], [102, 22], [102, 48], [8, 64]])}${L(0, 35, 8, 35)}${L(102, 35, 110, 35)}${L(55, 63, 55, 70)}${T(55, 35, 'K', 13)}`, cport, { fam: 'comp', tag: 'K', bal: 'all' });
  D('comp_cent', 'cp', 'کمپرسور گریز از مرکز', 'Centrifugal compressor', 80, 80, `${C(40, 44, 28)}${P('M16 30q24-4 38 24M18 58q18 6 32-6', 'n')}${L(0, 44, 12, 44)}${L(40, 16, 40, 0)}${L(40, 72, 40, 80)}${T(40, 44, 'K', 12)}`,
    [pt('in', 0, 44, 'W', [ANY], { req: 1 }), pt('out', 40, 0, 'N', [ANY], { req: 1 }), pt('sh', 40, 80, 'S', [SF])], { fam: 'comp', tag: 'K', bal: 'all' });
  D('comp_recip', 'cp', 'کمپرسور رفت‌وبرگشتی', 'Reciprocating compressor', 80, 80, `${C(40, 44, 28)}${R(30, 24, 20, 40)}${L(30, 44, 50, 44)}${L(0, 44, 12, 44)}${L(40, 16, 40, 0)}${L(40, 72, 40, 80)}${T(40, 34, 'K', 10)}`,
    [pt('in', 0, 44, 'W', [ANY], { req: 1 }), pt('out', 40, 0, 'N', [ANY], { req: 1 }), pt('sh', 40, 80, 'S', [SF])], { fam: 'comp', tag: 'K', bal: 'all' });
  D('comp_screw', 'cp', 'کمپرسور اسکرو', 'Screw compressor', 80, 80, `${C(40, 44, 28)}${C(32, 44, 10, 'n')}${C(48, 44, 10, 'n')}${L(0, 44, 12, 44)}${L(40, 16, 40, 0)}${L(40, 72, 40, 80)}`,
    [pt('in', 0, 44, 'W', [A, ANY], { req: 1 }), pt('out', 40, 0, 'N', [CA, ANY], { req: 1 }), pt('sh', 40, 80, 'S', [SF])], { fam: 'comp', tag: 'AC', bal: 'all' });
  D('blower', 'cp', 'بلوئر روتس', 'Roots blower', 70, 70, `${C(35, 38, 24)}${E(35, 30, 8, 11, 'n')}${E(35, 46, 8, 11, 'n')}${L(0, 38, 11, 38)}${L(35, 14, 35, 0)}${L(35, 62, 35, 70)}`, [pt('in', 0, 38, 'W', [A, ANY], { req: 1 }), pt('out', 35, 0, 'N', [A, ANY], { req: 1 }), pt('sh', 35, 70, 'S', [SF])], { fam: 'fan', tag: 'BL', bal: 'all' });
  const pump = (inner, o) => D(o.k, 'cp', o.fa, o.en, 50, 50, `${C(25, 28, 20)}${inner}${L(0, 28, 5, 28)}${L(36, 11.3, 36, 0)}${L(25, 48, 25, 50)}`,
    [pt('in', 0, 28, 'W', o.media || WAT.concat([OL, CH, ANY]), { req: 1 }), pt('out', 36, 0, 'N', o.media || [ANY], { req: 1 }), pt('sh', 25, 50, 'S', [SF])], { fam: 'pump', tag: o.tag || 'P', bal: 'all', inline: o.inline });
  pump(G([[14, 18], [14, 38], [38, 28]]), { k: 'pump_cent', fa: 'پمپ گریز از مرکز', en: 'Centrifugal pump' });
  pump(`${R(15, 19, 20, 18)}${L(25, 19, 25, 37)}`, { k: 'pump_pd', fa: 'پمپ جابه‌جایی مثبت', en: 'Positive-displacement pump' });
  pump(`${G([[14, 18], [14, 38], [38, 28]])}${T(25, 28, 'V', 9, 'k')}`, { k: 'pump_vac', fa: 'پمپ خلأ', en: 'Vacuum pump', tag: 'VP', media: [A, ANY] });
  pump(`${P('M12 28h26M25 18v20', 'n')}${G([[16, 20], [16, 36], [34, 28]])}`, { k: 'pump_vert', fa: 'پمپ عمودی (آب خنک)', en: 'Vertical turbine pump', tag: 'CWP' });
  pump(`${R(17, 22, 16, 12, 6)}${P('M25 22v-6', 'n')}`, { k: 'pump_dose', fa: 'پمپ دوزینگ', en: 'Dosing pump', tag: 'DP', media: [CH, ANY] });
  pump(`${P('M13 28q6-10 12 0t12 0', 'n')}`, { k: 'pump_sub', fa: 'پمپ شناور', en: 'Submersible pump', tag: 'SP' });
  const fan = (inner, k, fa, en, tag) => D(k, 'cp', fa, en, 60, 60, `${C(30, 30, 24)}${inner}${L(0, 30, 6, 30)}${L(30, 6, 30, 0)}${L(30, 54, 30, 60)}`,
    [pt('in', 0, 30, 'W', [A, FL, ANY], { req: 1 }), pt('out', 30, 0, 'N', [A, FL, ANY], { req: 1 }), pt('sh', 30, 60, 'S', [SF])], { fam: 'fan', tag, bal: 'all' });
  fan(`${P('M30 30L30 10M30 30L47 40M30 30L13 40', 'n')}${C(30, 30, 3, 'k')}`, 'fan_cent', 'فن گریز از مرکز', 'Centrifugal fan', 'FN');
  fan(`${E(30, 30, 20, 7, 'n a')}${E(30, 30, 7, 20, 'n a')}`, 'fan_axial', 'فن محوری', 'Axial fan', 'FN');
  fan(`${P('M30 30L30 10M30 30L47 40M30 30L13 40', 'n')}${T(30, 52, 'FD', 8)}`, 'fan_fd', 'فن هوای احتراق (FD)', 'Forced-draught fan', 'FD');
  fan(`${P('M30 30L30 10M30 30L47 40M30 30L13 40', 'n')}${T(30, 52, 'ID', 8)}`, 'fan_id', 'فن دودکش (ID)', 'Induced-draught fan', 'ID');
  D('ejector', 'cp', 'اجکتور بخار', 'Steam-jet ejector', 70, 40, `${P('M6 12L28 17V23L6 28Z M28 17H44L64 8V32L44 23H28')}${L(17, 0, 17, 14)}${L(0, 20, 6, 20)}${L(64, 20, 70, 20)}`,
    [pt('motive', 17, 0, 'N', STEAM, { req: 1 }), pt('suction', 0, 20, 'W', [ANY], { req: 1 }), pt('out', 70, 20, 'E', [ANY], { req: 1 })], { tag: 'EJ', bal: 'all' });

  // =============================================================== heat exchange & steam generation
  D('boiler', 'hx', 'بویلر', 'Boiler', 140, 160,
    `${R(10, 30, 120, 120, 4)}${E(70, 20, 30, 14)}${L(36, 40, 36, 120)}${L(60, 40, 60, 120)}${L(84, 40, 84, 120)}${L(108, 40, 108, 120)}${R(56, 134, 28, 16, 2)}${P('M64 144q4-8 6-2t6-4', 'n a')}${L(70, 0, 70, 6)}${L(0, 110, 10, 110)}${L(0, 85, 10, 85)}${L(130, 60, 140, 60)}${L(130, 125, 140, 125)}${L(70, 150, 70, 160)}${T(70, 80, 'B', 16)}`,
    [pt('steam', 70, 0, 'N', STEAM, { req: 1 }), pt('fuel', 0, 110, 'W', [FG, OL], { req: 1 }), pt('air', 0, 85, 'W', [A], { req: 1 }), pt('flue', 140, 60, 'E', [FL], { req: 1 }), pt('fw', 140, 125, 'E', [FW], { req: 1 }), pt('bd', 70, 160, 'S', [WW, FW])],
    { fam: 'boiler', tag: 'B', bal: 'all' });
  D('hrsg', 'hx', 'بویلر بازیاب (HRSG)', 'HRSG', 320, 160,
    `${R(10, 50, 300, 100, 3)}${E(90, 28, 52, 14)}${E(200, 28, 38, 12)}${[40, 70, 100, 150, 190, 230, 270].map((x, i) => P(`M${x} 64q8 8 0 16t0 16t0 16`, 'n a')).join('')}${L(70, 42, 70, 70, 'd')}${L(0, 100, 10, 100)}${L(310, 100, 320, 100)}${L(90, 0, 90, 14)}${L(200, 0, 200, 16)}${L(270, 150, 270, 160)}${L(215, 150, 215, 160)}${L(140, 150, 140, 160)}${T(160, 124, 'HRSG', 13)}`,
    [pt('gin', 0, 100, 'W', [FL], { req: 1, label: 'gas in' }), pt('gout', 320, 100, 'E', [FL], { req: 1, label: 'gas out' }), pt('hp', 90, 0, 'N', [SH, SM], { req: 1, label: 'HP steam' }), pt('lp', 200, 0, 'N', [SL, SM], { label: 'LP steam' }),
      pt('fw', 270, 160, 'S', [FW, CD], { req: 1, label: 'feedwater' }), pt('cond', 215, 160, 'S', [CD, FW], { label: 'condensate' }), pt('bd', 140, 160, 'S', [WW, FW], { label: 'blowdown' })],
    { fam: 'hrsg', tag: 'HRSG', bal: 'all', unit: 'HR' });
  const coil = (k, fa, en, gas, wat, tag) => D(k, 'hx', fa, en, 80, 100, `${R(8, 8, 64, 84, 2)}${P('M24 18h32q8 0 8 8t-8 8H24q-8 0-8 8t8 8h32q8 0 8 8t-8 8H24q-8 0-8 8t8 8h32', 'n a')}${L(0, 50, 8, 50)}${L(72, 50, 80, 50)}${L(40, 0, 40, 8)}${L(40, 92, 40, 100)}`,
    [pt('gin', 0, 50, 'W', [FL], { req: 1 }), pt('gout', 80, 50, 'E', [FL], { req: 1 }), pt('top', 40, 0, 'N', wat, { req: 1 }), pt('bot', 40, 100, 'S', wat, { req: 1 })], { fam: 'hx', tag, bal: 'medium' });
  coil('hrsg_sh', 'سوپرهیتر', 'Superheater', 1, [SH, SM, SL], 'SH');
  coil('hrsg_rh', 'ری‌هیتر', 'Reheater', 1, [SM, SH], 'RH');
  coil('hrsg_ev', 'اواپراتور', 'Evaporator', 1, [FW, SH, SM, SL], 'EV');
  coil('hrsg_eco', 'اکونومایزر', 'Economizer', 1, [FW], 'ECO');
  coil('hrsg_ph', 'پیش‌گرمکن میعانات', 'Condensate preheater', 1, [CD, FW], 'CPH');
  D('drum', 'hx', 'درام بخار', 'Steam drum', 130, 50, `${R(4, 8, 122, 34, 17)}${P('M12 28q10-5 20 0t20 0t20 0t20 0t20 0', 'n a')}${L(65, 0, 65, 8)}${L(0, 25, 4, 25)}${L(40, 42, 40, 50)}${L(90, 42, 90, 50)}${L(126, 25, 130, 25)}`,
    [pt('steam', 65, 0, 'N', STEAM, { req: 1 }), pt('fw', 0, 25, 'W', [FW], { req: 1 }), pt('down', 40, 50, 'S', [FW]), pt('riser', 90, 50, 'S', [FW, STEAM]), pt('bd', 130, 25, 'E', [WW, FW])], { fam: 'vessel', tag: 'D', bal: 'medium' });
  D('hx_st', 'hx', 'مبدل پوسته و لوله', 'Shell & tube exchanger', 120, 54, `${R(10, 10, 100, 34, 6)}${L(28, 10, 28, 44, 'd')}${L(60, 10, 60, 44, 'd')}${L(92, 10, 92, 44, 'd')}${L(10, 22, 110, 22, 'n')}${L(10, 32, 110, 32, 'n')}${L(0, 27, 10, 27)}${L(110, 27, 120, 27)}${L(24, 0, 24, 10)}${L(96, 44, 96, 54)}`,
    [pt('tin', 0, 27, 'W', [ANY], { req: 1, label: 'tube in' }), pt('tout', 120, 27, 'E', [ANY], { req: 1, label: 'tube out' }), pt('sin', 24, 0, 'N', [ANY], { req: 1, label: 'shell in' }), pt('sout', 96, 54, 'S', [ANY], { req: 1, label: 'shell out' })], { fam: 'hx', tag: 'E', bal: 'medium' });
  D('hx_plate', 'hx', 'مبدل صفحه‌ای', 'Plate exchanger', 90, 70, `${R(14, 8, 62, 54, 2)}${[24, 32, 40, 48, 56, 64].map(x => L(x, 8, x, 62)).join('')}${L(0, 20, 14, 20)}${L(0, 50, 14, 50)}${L(76, 20, 90, 20)}${L(76, 50, 90, 50)}`,
    [pt('hin', 0, 20, 'W', [ANY], { req: 1 }), pt('hout', 90, 20, 'E', [ANY], { req: 1 }), pt('cin', 0, 50, 'W', [ANY], { req: 1 }), pt('cout', 90, 50, 'E', [ANY], { req: 1 })], { fam: 'hx', tag: 'E', bal: 'medium' });
  D('hx_air', 'hx', 'مبدل هوایی (فن‌فین)', 'Air-cooled exchanger', 120, 80, `${R(10, 34, 100, 34, 3)}${P('M18 40l10 22l10-22l10 22l10-22l10 22l10-22l10 22l10-22', 'n')}${G([[40, 30], [80, 30], [60, 8]])}${L(60, 8, 60, 0)}${L(0, 51, 10, 51)}${L(110, 51, 120, 51)}`,
    [pt('in', 0, 51, 'W', [ANY], { req: 1 }), pt('out', 120, 51, 'E', [ANY], { req: 1 })], { fam: 'hx', tag: 'AC', bal: 'medium' });
  D('hx_u', 'hx', 'مبدل (ساده)', 'Exchanger (simple)', 60, 40, `${C(30, 20, 16)}${P('M16 20h8l4-8l4 16l4-8h8', 'n')}${L(0, 20, 14, 20)}${L(46, 20, 60, 20)}${L(30, 0, 30, 4)}${L(30, 36, 30, 40)}`,
    [pt('hin', 0, 20, 'W', [ANY], { req: 1 }), pt('hout', 60, 20, 'E', [ANY], { req: 1 }), pt('cin', 30, 0, 'N', [ANY], { req: 1 }), pt('cout', 30, 40, 'S', [ANY], { req: 1 })], { fam: 'hx', tag: 'E', bal: 'medium' });
  D('condenser', 'hx', 'کندانسور سطحی', 'Surface condenser', 160, 84, `${R(8, 10, 144, 46, 20)}${P('M20 24h120M20 32h120M20 40h120', 'n d')}${R(40, 56, 80, 14, 3)}${L(80, 0, 80, 10)}${L(80, 70, 80, 84)}${L(0, 28, 8, 28)}${L(152, 28, 160, 28)}${L(132, 0, 132, 12)}`,
    [pt('steam', 80, 0, 'N', [SL, SM, CD], { req: 1, label: 'steam' }), pt('cond', 80, 84, 'S', [CD], { req: 1, label: 'condensate' }), pt('cwin', 0, 28, 'W', [CW], { req: 1, label: 'CW in' }), pt('cwout', 160, 28, 'E', [CW], { req: 1, label: 'CW out' }), pt('vent', 132, 0, 'N', [A, ANY], { label: 'air removal' })],
    { fam: 'cond', tag: 'CND', bal: 'all' });
  D('condenser_air', 'hx', 'کندانسور هوایی (ACC)', 'Air-cooled condenser', 170, 110, `${G([[10, 90], [85, 30], [160, 90]])}${P('M30 74L85 40L140 74', 'n')}${G([[65, 24], [105, 24], [85, 6]])}${L(85, 6, 85, 0)}${L(0, 90, 10, 90)}${L(85, 90, 85, 110)}${T(85, 74, 'ACC', 11)}`,
    [pt('steam', 0, 90, 'W', [SL, SM], { req: 1 }), pt('cond', 85, 110, 'S', [CD], { req: 1 })], { fam: 'cond', tag: 'ACC', bal: 'medium' });
  D('cooling_tower', 'hx', 'برج خنک‌کن', 'Cooling tower', 160, 150,
    `${G([[24, 36], [136, 36], [150, 124], [10, 124]])}${R(6, 124, 148, 18, 2)}${P('M34 60q10 8 20 0t20 0t20 0t20 0M32 80q10 8 20 0t20 0t20 0t20 0M30 100q10 8 20 0t20 0t20 0t20 0', 'n a')}${R(46, 24, 68, 12, 2)}${G([[60, 22], [100, 22], [80, 6]])}${P('M60 4q4-6 8 0M92 4q4-6 8 0', 'n d')}${L(0, 60, 24, 60)}${L(40, 142, 40, 150)}${L(120, 142, 120, 150)}${L(154, 132, 160, 132)}`,
    [pt('hot', 0, 60, 'W', [CW], { req: 1, label: 'hot water' }), pt('cold', 40, 150, 'S', [CW], { req: 1, label: 'cold water' }), pt('bd', 120, 150, 'S', [WW, CW], { label: 'blowdown' }), pt('mu', 160, 132, 'E', [RW, DM, WAT], { label: 'make-up' })],
    { fam: 'ct', tag: 'CT', bal: 'medium' });
  D('deaerator', 'hx', 'دی‌ایریتور', 'Deaerator', 150, 84, `${R(8, 28, 134, 40, 20)}${R(40, 8, 40, 24, 8)}${P('M44 18h32M44 24h32', 'n d')}${L(0, 48, 8, 48)}${L(100, 0, 100, 8)}${L(60, 0, 60, 8)}${L(75, 68, 75, 84)}${L(120, 8, 120, 28)}`,
    [pt('in', 0, 48, 'W', [CD, DM, FW], { req: 1, label: 'condensate' }), pt('steam', 100, 0, 'N', STEAM, { req: 1, label: 'heating steam' }), pt('vent', 60, 0, 'N', [A, ANY], { label: 'vent' }), pt('out', 75, 84, 'S', [FW], { req: 1, label: 'feedwater' })], { fam: 'vessel', tag: 'DA', bal: 'all' });
  const fwh = (k, fa, en) => D(k, 'hx', fa, en, 110, 46, `${R(10, 10, 90, 26, 13)}${P('M22 18h66a8 8 0 0 1 0 14H22', 'n')}${L(0, 25, 10, 25)}${L(100, 25, 110, 25)}${L(30, 0, 30, 10)}${L(80, 36, 80, 46)}`,
    [pt('in', 0, 25, 'W', [FW, CD], { req: 1 }), pt('out', 110, 25, 'E', [FW, CD], { req: 1 }), pt('steam', 30, 0, 'N', STEAM, { req: 1 }), pt('drain', 80, 46, 'S', [CD], { req: 1 })], { fam: 'hx', tag: 'FWH', bal: 'medium' });
  fwh('fwh_lp', 'گرمکن آب تغذیه LP', 'LP feedwater heater'); fwh('fwh_hp', 'گرمکن آب تغذیه HP', 'HP feedwater heater');
  D('chiller', 'hx', 'چیلر', 'Chiller', 100, 70, `${R(8, 8, 84, 54, 4)}${P('M50 20v30M38 28l24 14M62 28l-24 14', 'n')}${L(0, 20, 8, 20)}${L(0, 50, 8, 50)}${L(92, 20, 100, 20)}${L(92, 50, 100, 50)}${L(50, 0, 50, 8)}`,
    [pt('chw_in', 0, 50, 'W', [CW], { req: 1 }), pt('chw_out', 0, 20, 'W', [CW], { req: 1 }), pt('cw_in', 100, 20, 'E', [CW], { req: 1 }), pt('cw_out', 100, 50, 'E', [CW], { req: 1 }), pt('e', 50, 0, 'N', [EL, STEAM])], { fam: 'hx', tag: 'CH', bal: 'medium' });
  D('aph', 'hx', 'پیش‌گرمکن هوا (APH)', 'Air preheater', 90, 90, `${C(45, 45, 34)}${L(45, 11, 45, 79, 'n')}${L(11, 45, 79, 45, 'n')}${L(0, 28, 20, 28)}${L(70, 28, 90, 28)}${L(0, 62, 20, 62)}${L(70, 62, 90, 62)}`,
    [pt('gin', 0, 28, 'W', [FL], { req: 1 }), pt('gout', 90, 28, 'E', [FL], { req: 1 }), pt('ain', 0, 62, 'W', [A], { req: 1 }), pt('aout', 90, 62, 'E', [A], { req: 1 })], { fam: 'hx', tag: 'APH', bal: 'medium' });
  D('oil_cooler', 'hx', 'خنک‌کن روغن', 'Oil cooler', 80, 40, `${R(8, 8, 64, 24, 12)}${P('M18 20h44', 'n d')}${L(0, 20, 8, 20)}${L(72, 20, 80, 20)}${L(20, 0, 20, 8)}${L(60, 32, 60, 40)}`,
    [pt('oin', 0, 20, 'W', [OL], { req: 1 }), pt('oout', 80, 20, 'E', [OL], { req: 1 }), pt('win', 20, 0, 'N', [CW, WAT], { req: 1 }), pt('wout', 60, 40, 'S', [CW, WAT], { req: 1 })], { fam: 'hx', tag: 'OC', bal: 'medium' });

  // =============================================================== combustion & flue gas
  D('inlet_filter', 'cb', 'فیلتر هوای ورودی', 'Inlet air filter house', 80, 100, `${R(10, 24, 60, 72, 3)}${[22, 34, 46, 58].map(x => L(x, 28, x - 8, 92)).join('')}${P('M10 24L40 6L70 24', 'n')}${L(40, 0, 40, 6)}${L(70, 70, 80, 70)}`,
    [pt('amb', 40, 0, 'N', [A], { label: 'ambient air' }), pt('out', 80, 70, 'E', [A], { req: 1 })], { fam: 'filter', tag: 'F', bal: 'all' });
  D('evap_cooler', 'cb', 'خنک‌کنندهٔ تبخیری ورودی', 'Evaporative inlet cooler', 70, 90, `${R(10, 14, 50, 70, 3)}${P('M22 28q4 8 0 14t0 14M38 28q4 8 0 14t0 14M54 28q4 8 0 14t0 14', 'n a')}${L(35, 0, 35, 14)}${L(0, 49, 10, 49)}${L(60, 49, 70, 49)}`,
    [pt('in', 0, 49, 'W', [A], { req: 1 }), pt('out', 70, 49, 'E', [A], { req: 1 }), pt('water', 35, 0, 'N', [DM, RW], { label: 'water' })], { fam: 'filter', tag: 'EC', bal: 'medium' });
  D('silencer', 'cb', 'صداخفه‌کن', 'Silencer', 70, 34, `${R(8, 4, 54, 26, 6)}${L(8, 12, 62, 12, 'n d')}${L(8, 22, 62, 22, 'n d')}${L(0, 17, 8, 17)}${L(62, 17, 70, 17)}`, [pt('in', 0, 17, 'W', [A, FL, ANY]), pt('out', 70, 17, 'E', [A, FL, ANY])], { tag: 'SIL', inline: 1, bal: 'all' });
  D('duct_burner', 'cb', 'مشعل کانال', 'Duct burner', 60, 60, `${R(8, 14, 44, 40, 2)}${P('M22 44q4-12 8-2t8-8', 'n a')}${L(30, 0, 30, 14)}${L(0, 34, 8, 34)}${L(52, 34, 60, 34)}`,
    [pt('gin', 0, 34, 'W', [FL], { req: 1 }), pt('gout', 60, 34, 'E', [FL], { req: 1 }), pt('fuel', 30, 0, 'N', [FG], { req: 1 })], { fam: 'comb', tag: 'DB', bal: 'all' });
  D('scr', 'cb', 'راکتور SCR', 'SCR reactor', 80, 110, `${R(10, 10, 60, 90, 3)}${[34, 52].map(y => R(16, y, 48, 10, 0, 'n d')).join('')}${L(0, 55, 10, 55)}${L(70, 55, 80, 55)}${L(40, 0, 40, 10)}${T(40, 82, 'SCR', 10)}`,
    [pt('in', 0, 55, 'W', [FL], { req: 1 }), pt('out', 80, 55, 'E', [FL], { req: 1 }), pt('nh3', 40, 0, 'N', [CH], { req: 1, label: 'NH₃ / urea' })], { fam: 'comb', tag: 'SCR', bal: 'medium' });
  D('co_cat', 'cb', 'کاتالیست CO', 'CO catalyst', 60, 100, `${R(10, 10, 40, 80, 3)}${[34, 50, 66].map(y => L(14, y, 46, y, 'd')).join('')}${L(0, 50, 10, 50)}${L(50, 50, 60, 50)}${T(30, 22, 'CO', 9)}`, [pt('in', 0, 50, 'W', [FL], { req: 1 }), pt('out', 60, 50, 'E', [FL], { req: 1 })], { fam: 'comb', tag: 'COC', bal: 'all' });
  D('stack', 'cb', 'دودکش', 'Stack', 50, 170, `${G([[14, 24], [36, 24], [40, 150], [10, 150]])}${R(12, 150, 26, 10, 0)}${P('M16 14q-4-8 4-12t8 4q8-6 10 4', 'n d')}${L(0, 140, 12, 140)}`,
    [pt('in', 0, 140, 'W', [FL], { req: 1 })], { fam: 'stack', tag: 'STK' });
  D('diverter', 'cb', 'دمپر انحراف / بای‌پس', 'Diverter damper', 70, 70, `${R(8, 14, 54, 42, 2)}${L(18, 50, 52, 20, 'th')}${L(0, 35, 8, 35)}${L(62, 35, 70, 35)}${L(35, 0, 35, 14)}`,
    [pt('in', 0, 35, 'W', [FL, A], { req: 1 }), pt('out', 70, 35, 'E', [FL, A], { req: 1 }), pt('byp', 35, 0, 'N', [FL, A], { label: 'bypass' })], { tag: 'DD', bal: 'all' });
  D('flare', 'cb', 'فلر', 'Flare', 40, 130, `${L(20, 40, 20, 124, 'th')}${P('M20 38q-12-12 0-26q12 14 0 26z', 'a')}${R(10, 120, 20, 8)}${L(0, 110, 20, 110)}`, [pt('in', 0, 110, 'W', [FG, FL, ANY], { req: 1 })], { tag: 'FLR' });
  D('fgd', 'cb', 'اسکرابر / FGD', 'Flue-gas scrubber', 90, 140, `${R(14, 20, 62, 110, 8)}${P('M26 50q8 6 16 0t16 0M26 70q8 6 16 0t16 0M26 90q8 6 16 0t16 0', 'n a')}${L(0, 100, 14, 100)}${L(45, 0, 45, 20)}${L(76, 50, 90, 50)}${L(45, 130, 45, 140)}`,
    [pt('in', 0, 100, 'W', [FL], { req: 1 }), pt('out', 45, 0, 'N', [FL], { req: 1 }), pt('reagent', 90, 50, 'E', [CH, RW]), pt('waste', 45, 140, 'S', [WW, SG])], { fam: 'comb', tag: 'FGD', bal: 'medium' });
  D('baghouse', 'cb', 'فیلتر کیسه‌ای / ESP', 'Baghouse / ESP', 100, 110, `${R(10, 14, 80, 86, 3)}${[28, 46, 64, 82].map(x => L(x, 24, x, 84, 'd')).join('')}${G([[26, 100], [74, 100], [60, 110], [40, 110]])}${L(0, 60, 10, 60)}${L(90, 60, 100, 60)}`,
    [pt('in', 0, 60, 'W', [FL], { req: 1 }), pt('out', 100, 60, 'E', [FL], { req: 1 }), pt('ash', 50, 110, 'S', [SG, ANY])], { fam: 'filter', tag: 'BH', bal: 'medium' });
  D('fuel_skid', 'cb', 'اسکید تنظیم گاز سوخت', 'Fuel-gas conditioning skid', 100, 60, `${R(8, 8, 84, 44, 3)}${T(50, 24, 'FGS', 11)}${L(20, 38, 80, 38, 'n d')}${L(0, 30, 8, 30)}${L(92, 30, 100, 30)}`,
    [pt('in', 0, 30, 'W', [FG], { req: 1 }), pt('out', 100, 30, 'E', [FG], { req: 1 })], { fam: 'filter', tag: 'FGS', inline: 1, bal: 'all' });

  // =============================================================== vessels & tanks
  const vess = (k, fa, en, w, h, inner, ports, o) => D(k, 've', fa, en, w, h, inner, ports, Object.assign({ fam: 'vessel', tag: 'V', bal: 'medium' }, o || {}));
  vess('vessel_v', 'ظرف عمودی', 'Vertical vessel', 56, 120, `${R(6, 12, 44, 96, 22)}${L(28, 0, 28, 12)}${L(28, 108, 28, 120)}${L(0, 36, 6, 36)}${L(0, 84, 6, 84)}${L(50, 36, 56, 36)}${L(50, 84, 56, 84)}`,
    [pt('top', 28, 0, 'N'), pt('bot', 28, 120, 'S'), pt('w1', 0, 36, 'W'), pt('w2', 0, 84, 'W'), pt('e1', 56, 36, 'E'), pt('e2', 56, 84, 'E')]);
  vess('vessel_h', 'ظرف افقی', 'Horizontal vessel', 130, 56, `${R(12, 8, 106, 38, 19)}${L(36, 0, 36, 8)}${L(94, 0, 94, 8)}${L(36, 46, 36, 56)}${L(94, 46, 94, 56)}${L(0, 27, 12, 27)}${L(118, 27, 130, 27)}`,
    [pt('l', 0, 27, 'W'), pt('r', 130, 27, 'E'), pt('t1', 36, 0, 'N'), pt('t2', 94, 0, 'N'), pt('b1', 36, 56, 'S'), pt('b2', 94, 56, 'S')]);
  vess('ko_drum', 'ظرف جداکنندهٔ مایع (KO)', 'Knock-out drum', 56, 120, `${R(6, 12, 44, 96, 22)}${L(10, 44, 46, 44, 'n d')}${P('M14 84q6-5 12 0t12 0', 'n a')}${L(28, 0, 28, 12)}${L(28, 108, 28, 120)}${L(0, 60, 6, 60)}`,
    [pt('gas', 28, 0, 'N', [ANY], { label: 'gas out' }), pt('liq', 28, 120, 'S', [ANY], { label: 'liquid out' }), pt('in', 0, 60, 'W', [ANY], { req: 1 })], { tag: 'KO' });
  vess('flash_tank', 'مخزن فلش', 'Flash tank', 56, 110, `${R(6, 12, 44, 86, 22)}${P('M14 76q6-5 12 0t12 0', 'n a')}${L(28, 0, 28, 12)}${L(28, 98, 28, 110)}${L(0, 50, 6, 50)}`,
    [pt('vap', 28, 0, 'N', [SL, SM, ANY], { label: 'vapour' }), pt('liq', 28, 110, 'S', [CD, WW, ANY], { label: 'liquid' }), pt('in', 0, 50, 'W', [ANY], { req: 1 })], { tag: 'FT' });
  vess('hotwell', 'هات‌ول / مخزن میعانات', 'Hotwell / condensate tank', 100, 54, `${R(8, 8, 84, 38, 5)}${P('M14 30q6-5 12 0t12 0t12 0t12 0t12 0', 'n a')}${L(30, 0, 30, 8)}${L(70, 46, 70, 54)}${L(0, 27, 8, 27)}${L(92, 27, 100, 27)}`,
    [pt('in', 30, 0, 'N', [CD]), pt('out', 70, 54, 'S', [CD]), pt('l', 0, 27, 'W', [CD]), pt('r', 100, 27, 'E', [CD])], { tag: 'HW' });
  const tank = (k, fa, en, roof) => D(k, 've', fa, en, 100, 110, `${R(8, 24, 84, 80, 2)}${roof}${P('M12 70q6-5 12 0t12 0t12 0t12 0t12 0t12 0', 'n a')}${L(0, 94, 8, 94)}${L(92, 94, 100, 94)}${L(50, 104, 50, 110)}`,
    [pt('top', 50, 0, 'N', [ANY], { label: 'top / vent' }), pt('l', 0, 94, 'W', [ANY]), pt('r', 100, 94, 'E', [ANY]), pt('bot', 50, 110, 'S', [ANY])], { fam: 'tank', tag: 'TK', bal: 'medium' });
  tank('tank_roof', 'مخزن سقف ثابت', 'Fixed-roof tank', `${P('M8 24L50 6L92 24', '')}${L(50, 0, 50, 6)}`);
  tank('tank_float', 'مخزن سقف شناور', 'Floating-roof tank', `${R(8, 24, 84, 6, 0)}${L(50, 0, 50, 24)}`);
  D('tank_open', 've', 'مخزن / استخر باز', 'Open tank / basin', 110, 70, `${P('M8 12V60H102V12')}${P('M12 34q6-5 12 0t12 0t12 0t12 0t12 0t12 0t12 0', 'n a')}${L(55, 0, 55, 12)}${L(0, 50, 8, 50)}${L(102, 50, 110, 50)}${L(55, 60, 55, 70)}`,
    [pt('top', 55, 0, 'N'), pt('l', 0, 50, 'W'), pt('r', 110, 50, 'E'), pt('bot', 55, 70, 'S')], { fam: 'tank', tag: 'TK', bal: 'medium' });
  D('sphere', 've', 'مخزن کروی', 'Spherical vessel', 110, 120, `${C(55, 52, 44)}${L(24, 84, 16, 120)}${L(86, 84, 94, 120)}${L(55, 0, 55, 8)}${L(0, 52, 11, 52)}${L(99, 52, 110, 52)}`,
    [pt('top', 55, 0, 'N'), pt('l', 0, 52, 'W'), pt('r', 110, 52, 'E')], { fam: 'tank', tag: 'SPH', bal: 'medium' });
  D('day_tank', 've', 'مخزن روزانه سوخت', 'Day tank', 70, 50, `${R(8, 8, 54, 34, 3)}${T(35, 25, 'DT', 11)}${L(35, 0, 35, 8)}${L(0, 30, 8, 30)}${L(62, 30, 70, 30)}`, [pt('top', 35, 0, 'N', [OL, FG]), pt('l', 0, 30, 'W', [OL]), pt('r', 70, 30, 'E', [OL])], { fam: 'tank', tag: 'DT', bal: 'medium' });
  D('receiver', 've', 'مخزن هوای فشرده', 'Air receiver', 100, 56, `${R(10, 8, 80, 38, 19)}${L(30, 0, 30, 8)}${L(70, 46, 70, 56)}${L(0, 27, 10, 27)}`, [pt('in', 0, 27, 'W', [CA, A, ANY], { req: 1 }), pt('out', 70, 56, 'S', [CA, A, ANY], { req: 1 }), pt('t', 30, 0, 'N', [CA, ANY])], { fam: 'vessel', tag: 'RCV', bal: 'medium' });
  D('sump', 've', 'سامپ / حوضچه', 'Sump / pit', 90, 60, `${P('M8 8V50H82V8')}${P('M12 34q6-5 12 0t12 0t12 0t12 0t12 0', 'n a')}${L(45, 0, 45, 8)}${L(45, 50, 45, 60)}`, [pt('in', 45, 0, 'N', [ANY]), pt('out', 45, 60, 'S', [ANY])], { fam: 'tank', tag: 'SMP', bal: 'medium' });

  // =============================================================== water & effluent
  const wtb = (k, fa, en, w, h, inner, ports, o) => D(k, 'wt', fa, en, w, h, inner, ports, Object.assign({ fam: 'wt', tag: 'WT', bal: 'all' }, o || {}));
  wtb('intake', 'آبگیر / ایستگاه پمپاژ', 'Water intake', 100, 70, `${R(8, 10, 84, 50, 3)}${P('M14 36q6-5 12 0t12 0t12 0t12 0', 'n a')}${L(60, 14, 60, 56, 'n d')}${L(92, 40, 100, 40)}`, [pt('out', 100, 40, 'E', [RW], { req: 1 })], { tag: 'INT' });
  wtb('clarifier', 'زلال‌ساز', 'Clarifier', 120, 80, `${P('M8 20H112L100 66H20Z')}${L(60, 0, 60, 40)}${L(60, 40, 60, 66, 'n d')}${L(0, 28, 8, 28)}${L(112, 28, 120, 28)}${L(60, 66, 60, 80)}`, [pt('in', 0, 28, 'W', [RW, WW], { req: 1 }), pt('out', 120, 28, 'E', [RW, WW], { req: 1 }), pt('sludge', 60, 80, 'S', [SG, WW])], { tag: 'CLR' });
  const vtreat = (k, fa, en, lab, tag) => wtb(k, fa, en, 60, 110, `${R(8, 10, 44, 90, 20)}${P('M14 60h32M14 72h32M14 84h32', 'n d')}${T(30, 36, lab, 10)}${L(30, 0, 30, 10)}${L(30, 100, 30, 110)}${L(0, 50, 8, 50)}${L(52, 70, 60, 70)}`,
    [pt('in', 30, 0, 'N', [RW, DM, WW], { req: 1 }), pt('out', 30, 110, 'S', [RW, DM, WW], { req: 1 }), pt('regen', 0, 50, 'W', [CH, WW]), pt('waste', 60, 70, 'E', [WW])], { tag });
  vtreat('filter_media', 'فیلتر شنی / چندلایه', 'Media filter', 'MMF', 'MMF'); vtreat('softener', 'نرم‌کننده / تبادل یونی', 'Softener / ion exchange', 'IX', 'IX'); vtreat('carbon_filter', 'فیلتر کربن فعال', 'Activated-carbon filter', 'AC', 'ACF'); vtreat('degasser', 'گاززدا', 'Degasser', 'DG', 'DG');
  wtb('demin_unit', 'واحد آب بدون املاح', 'Demineralisation unit', 130, 80, `${R(8, 12, 114, 56, 4)}${T(30, 40, 'C', 12)}${T(65, 40, 'A', 12)}${T(100, 40, 'MB', 11)}${L(48, 12, 48, 68, 'n d')}${L(83, 12, 83, 68, 'n d')}${L(0, 40, 8, 40)}${L(122, 40, 130, 40)}${L(65, 68, 65, 80)}`,
    [pt('in', 0, 40, 'W', [RW, WW], { req: 1 }), pt('out', 130, 40, 'E', [DM], { req: 1 }), pt('regen', 65, 80, 'S', [WW, CH])], { tag: 'DM' });
  wtb('ro_unit', 'واحد اسمز معکوس (RO)', 'Reverse-osmosis unit', 130, 60, `${R(10, 10, 110, 22, 11)}${R(10, 36, 110, 14, 7)}${T(65, 21, 'RO', 11)}${L(0, 21, 10, 21)}${L(120, 21, 130, 21)}${L(65, 50, 65, 60)}`,
    [pt('feed', 0, 21, 'W', [RW, WW], { req: 1 }), pt('perm', 130, 21, 'E', [DM, RW], { req: 1, label: 'permeate' }), pt('rej', 65, 60, 'S', [WW], { req: 1, label: 'reject' })], { tag: 'RO' });
  wtb('uf_unit', 'واحد اولترافیلتراسیون', 'Ultrafiltration unit', 110, 54, `${R(8, 10, 94, 30, 15)}${T(55, 25, 'UF', 11)}${L(0, 25, 8, 25)}${L(102, 25, 110, 25)}${L(55, 40, 55, 54)}`, [pt('in', 0, 25, 'W', [RW, WW], { req: 1 }), pt('out', 110, 25, 'E', [RW, DM, WW], { req: 1 }), pt('bw', 55, 54, 'S', [WW])], { tag: 'UF' });
  wtb('dosing_skid', 'اسکید تزریق مواد شیمیایی', 'Chemical dosing skid', 80, 70, `${R(8, 8, 36, 40, 2)}${C(62, 36, 10)}${G([[56, 30], [56, 42], [68, 36]])}${L(44, 36, 52, 36)}${L(72, 36, 80, 36)}`, [pt('out', 80, 36, 'E', [CH], { req: 1 })], { tag: 'CD' });
  wtb('neutral_pit', 'حوضچهٔ خنثی‌سازی', 'Neutralisation pit', 110, 70, `${P('M8 12V60H102V12')}${P('M12 36q6-5 12 0t12 0t12 0t12 0t12 0t12 0', 'n a')}${T(55, 24, 'pH', 11)}${L(0, 36, 8, 36)}${L(102, 36, 110, 36)}${L(55, 0, 55, 12)}`,
    [pt('in', 0, 36, 'W', [WW], { req: 1 }), pt('out', 110, 36, 'E', [WW], { req: 1 }), pt('reagent', 55, 0, 'N', [CH])], { tag: 'NP' });
  wtb('oil_sep', 'جداکنندهٔ روغن و آب (API)', 'Oil-water separator', 130, 64, `${R(8, 10, 114, 44, 3)}${L(40, 10, 40, 44, 'n d')}${L(80, 10, 80, 44, 'n d')}${P('M14 18h22', 'n a')}${L(0, 32, 8, 32)}${L(122, 32, 130, 32)}${L(100, 0, 100, 10)}`,
    [pt('in', 0, 32, 'W', [WW, OL], { req: 1 }), pt('out', 130, 32, 'E', [WW], { req: 1 }), pt('oil', 100, 0, 'N', [OL], { label: 'skimmed oil' })], { tag: 'OWS' });
  wtb('wwtp', 'تصفیه‌خانهٔ پساب', 'Wastewater treatment plant', 130, 70, `${R(8, 8, 114, 54, 5)}${T(65, 28, 'WWTP', 13)}${P('M20 46q8-6 16 0t16 0t16 0t16 0t16 0', 'n a')}${L(0, 35, 8, 35)}${L(122, 35, 130, 35)}${L(65, 62, 65, 70)}`,
    [pt('in', 0, 35, 'W', [WW], { req: 1 }), pt('out', 130, 35, 'E', [WW, RW], { req: 1 }), pt('sludge', 65, 70, 'S', [SG])], { tag: 'WWTP' });
  wtb('evap_pond', 'استخر تبخیر', 'Evaporation pond', 130, 54, `${P('M8 20q10-10 20 0t20 0t20 0t20 0t20 0t20 0V44H8Z')}${P('M20 34q6-4 12 0t12 0t12 0M60 34q6-4 12 0t12 0t12 0', 'n a')}${P('M30 14q2-8 6 0M70 12q2-8 6 0M100 14q2-8 6 0', 'n d')}${L(0, 34, 8, 34)}`, [pt('in', 0, 34, 'W', [WW, CW], { req: 1 })], { tag: 'EP' });
  wtb('sludge_press', 'پرس لجن', 'Sludge dewatering press', 100, 64, `${R(8, 12, 84, 30, 3)}${[24, 36, 48, 60, 72].map(x => L(x, 12, x, 42, 'n')).join('')}${L(0, 27, 8, 27)}${L(92, 27, 100, 27)}${L(50, 42, 50, 54)}${R(34, 54, 32, 8, 0)}`, [pt('in', 0, 27, 'W', [SG, WW], { req: 1 }), pt('filtrate', 100, 27, 'E', [WW]), pt('cake', 50, 64, 'S', [SG])], { tag: 'SDP' });
  wtb('discharge', 'نقطهٔ تخلیه به محیط', 'Discharge point (receiving water)', 100, 50, `${P('M8 14L40 14L50 24L40 34L8 34Z')}${P('M52 26q8-6 16 0t16 0M52 38q8-6 16 0t16 0', 'n a')}${L(0, 24, 8, 24)}`, [pt('in', 0, 24, 'W', [WW, CW], { req: 1 })], { tag: 'DP', bal: '' });

  // =============================================================== valves & in-line items (ports W/E; ctrl valves also a signal port)
  const bow = '<path d="M2 0L17 11L2 22Z M32 0L17 11L32 22Z"/>';
  const valve = (k, fa, en, inner, o) => D(k, 'vl', fa, en, 34, 22, bow.replace('M2 0L17 11L2 22Z M32 0L17 11L32 22Z', 'M2 0L17 11L2 22Z M32 0L17 11L32 22Z') + inner + L(0, 11, 2, 11) + L(32, 11, 34, 11),
    [pt('in', 0, 11, 'W', [ANY], { req: 1 }), pt('out', 34, 11, 'E', [ANY], { req: 1 })], Object.assign({ fam: 'valve', tag: 'XV', inline: 1, bal: 'all' }, o || {}));
  valve('v_gate', 'شیر کشویی', 'Gate valve', ''); valve('v_globe', 'شیر کروی', 'Globe valve', C(17, 11, 4, 'k')); valve('v_ball', 'شیر ساچمه‌ای', 'Ball valve', C(17, 11, 5, 'k'));
  valve('v_butterfly', 'شیر پروانه‌ای', 'Butterfly valve', L(17, 3, 17, 19, 'th')); valve('v_needle', 'شیر سوزنی', 'Needle valve', `${L(17, 11, 17, 3)}${L(12, 3, 22, 3)}`);
  valve('v_check', 'شیر یک‌طرفه', 'Check valve', `${G([[8, 3], [8, 19], [26, 11]])}${L(26, 3, 26, 19)}`, { tag: 'CK' });
  const cv = (k, fa, en, act, tag) => D(k, 'vl', fa, en, 34, 44, `${P('M2 22L17 33L2 44Z M32 22L17 33L32 44Z')}${act}${L(0, 33, 2, 33)}${L(32, 33, 34, 33)}`,
    [pt('in', 0, 33, 'W', [ANY], { req: 1 }), pt('out', 34, 33, 'E', [ANY], { req: 1 }), pt('sig', 17, 0, 'N', [SI], { label: 'control signal' })], { fam: 'valve', tag, inline: 1, inlet: 'in', outlet: 'out', bal: 'all' });
  cv('v_ctrl', 'شیر کنترل (پنوماتیک)', 'Control valve', `${P('M5 14a12 12 0 0 1 24 0Z')}${L(17, 14, 17, 33, 'n')}${L(17, 0, 17, 2, 'n')}`, 'CV');
  cv('v_mov', 'شیر موتوری', 'Motor-operated valve', `${C(17, 13, 8)}${T(17, 13, 'M', 9)}${L(17, 21, 17, 33, 'n')}`, 'MOV');
  cv('v_sol', 'شیر برقی', 'Solenoid valve', `${R(10, 6, 14, 12)}${T(17, 12, 'S', 9)}${L(17, 18, 17, 33, 'n')}`, 'SOV');
  cv('v_pcv', 'تنظیم‌کنندهٔ فشار', 'Pressure regulator', `${P('M5 14a12 12 0 0 1 24 0Z')}${L(17, 14, 17, 33, 'n')}${P('M17 33l-4 5', 'n')}`, 'PCV');
  D('v_3way', 'vl', 'شیر سه‌راهه', 'Three-way valve', 34, 36, `${P('M2 0L17 11L2 22Z M32 0L17 11L32 22Z M7 22L17 11L27 22L17 34Z')}${L(0, 11, 2, 11)}${L(32, 11, 34, 11)}${L(17, 32, 17, 36)}`,
    [pt('a', 0, 11, 'W', [ANY], { req: 1 }), pt('b', 34, 11, 'E', [ANY], { req: 1 }), pt('c', 17, 36, 'S', [ANY], { req: 1 })], { fam: 'valve', tag: 'XV', bal: 'all' });
  D('v_psv', 'vl', 'شیر اطمینان (PSV)', 'Safety / relief valve', 34, 46, `${P('M8 24L8 44L26 44L26 24L8 24')}${G([[8, 24], [26, 24], [17, 36]])}${P('M17 24v-8l-4-3l8-3l-8-3l4-3', 'n')}${L(17, 44, 17, 46)}${L(26, 34, 34, 34)}`,
    [pt('in', 17, 46, 'S', [ANY], { req: 1 }), pt('out', 34, 34, 'E', [ANY])], { fam: 'valve', tag: 'PSV' });
  D('steam_trap', 'vl', 'تله بخار', 'Steam trap', 34, 26, `${C(17, 13, 10)}${T(17, 13, 'T', 11)}${L(0, 13, 7, 13)}${L(27, 13, 34, 13)}`, [pt('in', 0, 13, 'W', [SH, SM, SL, CD], { req: 1 }), pt('out', 34, 13, 'E', [CD, ANY], { req: 1 })], { tag: 'ST-', inline: 1, bal: 'all' });
  D('strainer', 'vl', 'صافی Y', 'Y-strainer', 34, 30, `${L(0, 11, 34, 11, 'th')}${P('M10 11L20 11L28 26', 'n')}${R(24, 24, 8, 4)}`, [pt('in', 0, 11, 'W', [ANY], { req: 1 }), pt('out', 34, 11, 'E', [ANY], { req: 1 })], { tag: 'STR', inline: 1, bal: 'all', inlet: 'in' });
  D('reducer', 'vl', 'تبدیل (کاهنده)', 'Reducer', 34, 22, `${G([[2, 2], [32, 7], [32, 15], [2, 20]])}${L(0, 11, 2, 11)}${L(32, 11, 34, 11)}`, [pt('in', 0, 11, 'W', [ANY]), pt('out', 34, 11, 'E', [ANY])], { tag: 'RD', inline: 1, bal: 'all' });
  D('exp_joint', 'vl', 'اتصال انبساطی', 'Expansion joint', 34, 22, `${P('M8 4h18v14H8Z')}${P('M12 4v14M17 4v14M22 4v14', 'n')}${L(0, 11, 8, 11)}${L(26, 11, 34, 11)}`, [pt('in', 0, 11, 'W', [ANY]), pt('out', 34, 11, 'E', [ANY])], { tag: 'EJ-', inline: 1, bal: 'all' });
  D('blind', 'vl', 'اسپکتکل بلایند', 'Spectacle blind', 36, 22, `${C(10, 11, 7)}${C(24, 11, 7, 'k')}${L(0, 11, 3, 11)}${L(31, 11, 36, 11)}`, [pt('in', 0, 11, 'W', [ANY]), pt('out', 36, 11, 'E', [ANY])], { tag: 'SB', inline: 1, bal: 'all' });
  D('damper', 'vl', 'دمپر', 'Damper', 38, 28, `${R(6, 3, 26, 22, 1, 'n')}${L(10, 22, 28, 6, 'th')}${L(0, 14, 6, 14)}${L(32, 14, 38, 14)}`, [pt('in', 0, 14, 'W', [A, FL, ANY]), pt('out', 38, 14, 'E', [A, FL, ANY])], { fam: 'valve', tag: 'DMP', inline: 1, bal: 'all' });
  D('rupture', 'vl', 'دیسک انفجاری', 'Rupture disk', 26, 22, `${P('M13 2v18', 'th')}${P('M8 6q5 5 0 10', 'n')}${L(0, 11, 13, 11)}${L(13, 11, 26, 11)}`, [pt('in', 0, 11, 'W', [ANY]), pt('out', 26, 11, 'E', [ANY])], { tag: 'RD', inline: 1, bal: 'all' });
  D('vent', 'vl', 'تخلیه به اتمسفر', 'Vent to atmosphere', 30, 40, `${L(15, 40, 15, 12)}${G([[8, 14], [22, 14], [15, 2]])}`, [pt('in', 15, 40, 'S', [ANY], { req: 1 })], { tag: 'VNT' });
  D('drain', 'vl', 'درین', 'Drain', 30, 36, `${L(15, 0, 15, 20)}${G([[8, 20], [22, 20], [15, 32]])}`, [pt('in', 15, 0, 'N', [ANY], { req: 1 })], { tag: 'DRN' });

  // =============================================================== electrical
  D('transformer', 'el', 'ترانسفورماتور', 'Transformer', 50, 84, `${C(25, 30, 20)}${C(25, 54, 20)}${L(25, 0, 25, 10)}${L(25, 74, 25, 84)}`, [pt('hv', 25, 0, 'N', [EL], { req: 1, label: 'HV' }), pt('lv', 25, 84, 'S', [EL], { req: 1, label: 'LV' })], { fam: 'elec', tag: 'TR' });
  D('breaker', 'el', 'کلید قدرت (CB)', 'Circuit breaker', 34, 26, `${R(9, 3, 16, 16)}${L(11, 5, 23, 17)}${L(23, 5, 11, 17)}${L(0, 11, 9, 11)}${L(25, 11, 34, 11)}`, [pt('in', 0, 11, 'W', [EL], { req: 1 }), pt('out', 34, 11, 'E', [EL], { req: 1 })], { fam: 'sw', tag: 'CB', inline: 1 });
  D('disconnect', 'el', 'سکسیونر', 'Disconnect switch', 34, 26, `${C(8, 11, 2, 'k')}${C(26, 11, 2, 'k')}${L(8, 11, 24, 2)}${L(0, 11, 6, 11)}${L(28, 11, 34, 11)}`, [pt('in', 0, 11, 'W', [EL], { req: 1 }), pt('out', 34, 11, 'E', [EL], { req: 1 })], { fam: 'sw', tag: 'DS', inline: 1 });
  D('busbar', 'el', 'باس‌بار', 'Busbar', 320, 24, `${R(4, 9, 312, 6, 1, 'k')}`, [1, 2, 3, 4, 5, 6, 7, 8].map(i => pt('t' + i, 4 + (i - 1) * 44.5, 0, 'N', [EL])).concat([1, 2, 3, 4, 5, 6, 7, 8].map(i => pt('b' + i, 4 + (i - 1) * 44.5, 24, 'S', [EL]))), { fam: 'sw', tag: 'BUS', bal: '' });
  D('switchgear', 'el', 'تابلوی سوئیچگیر', 'Switchgear', 90, 60, `${R(6, 6, 78, 48, 2)}${T(45, 20, 'SWG', 11)}${L(18, 34, 18, 54, 'n d')}${L(45, 34, 45, 54, 'n d')}${L(72, 34, 72, 54, 'n d')}${L(45, 0, 45, 6)}${L(18, 54, 18, 60)}${L(72, 54, 72, 60)}`,
    [pt('in', 45, 0, 'N', [EL], { req: 1 }), pt('o1', 18, 60, 'S', [EL]), pt('o2', 72, 60, 'S', [EL])], { fam: 'sw', tag: 'SWG' });
  D('mcc', 'el', 'مرکز کنترل موتور', 'Motor control centre', 80, 56, `${R(6, 6, 68, 44, 2)}${T(40, 22, 'MCC', 11)}${L(20, 32, 60, 32, 'n d')}${L(40, 0, 40, 6)}${L(40, 50, 40, 56)}`, [pt('in', 40, 0, 'N', [EL], { req: 1 }), pt('out', 40, 56, 'S', [EL])], { fam: 'sw', tag: 'MCC' });
  D('grid', 'el', 'شبکهٔ برق', 'Power grid', 70, 90, `${P('M35 8L22 84M35 8L48 84M26 36H44M24 54H46M30 20H40', 'n')}${L(8, 28, 62, 28)}${L(35, 84, 35, 90)}${L(35, 0, 35, 8)}`, [pt('in', 35, 0, 'N', [EL], { req: 1 })], { tag: 'GRID' });
  D('battery', 'el', 'باتری / UPS', 'Battery / UPS', 50, 56, `${R(6, 12, 38, 38, 3)}${R(18, 6, 14, 6, 0)}${L(14, 24, 36, 24)}${L(14, 34, 36, 34)}${L(14, 42, 36, 42)}${L(25, 0, 25, 6)}`, [pt('in', 25, 0, 'N', [EL], { req: 1 })], { fam: 'bess', tag: 'BAT' });
  D('capacitor', 'el', 'بانک خازنی', 'Capacitor bank', 44, 50, `${L(22, 0, 22, 18)}${L(8, 18, 36, 18, 'th')}${L(8, 26, 36, 26, 'th')}${L(22, 26, 22, 44)}${P('M12 44h20M16 48h12', 'n')}`, [pt('in', 22, 0, 'N', [EL], { req: 1 })], { fam: 'sw', tag: 'CAP' });
  D('dg_set', 'el', 'دیزل ژنراتور اضطراری', 'Emergency diesel-generator set', 120, 70, `${R(6, 14, 108, 46, 4)}${C(40, 37, 16)}${T(40, 38, 'DE', 10)}${C(82, 37, 16)}${T(82, 38, 'G', 12)}${L(56, 37, 66, 37, 'th')}${L(0, 30, 6, 30)}${L(114, 37, 120, 37)}${L(40, 14, 40, 0)}`,
    [pt('fuel', 0, 30, 'W', [OL, FG], { req: 1 }), pt('out', 120, 37, 'E', [EL], { req: 1 }), pt('exh', 40, 0, 'N', [FL])], { fam: 'engine', tag: 'EDG', bal: '' });
  D('meter_kwh', 'el', 'کنتور انرژی (kWh)', 'Energy meter (kWh)', 40, 30, `${R(6, 3, 28, 24, 3)}${T(20, 15, 'kWh', 8)}${L(0, 15, 6, 15)}${L(34, 15, 40, 15)}`, [pt('in', 0, 15, 'W', [EL], { req: 1 }), pt('out', 40, 15, 'E', [EL], { req: 1 })], { fam: 'inst', tag: 'JQ', inline: 1 });

  // =============================================================== solar & storage
  D('pv_array', 'so', 'آرایهٔ فتوولتائیک', 'PV array', 130, 80, `${G([[14, 8], [120, 8], [106, 52], [0, 52]])}${[1, 2, 3, 4, 5].map(i => L(14 - i * 2.3 + i * 17.7, 8 + 0, i * 17.7 - 2.3, 52)).join('')}${[22, 36].map(y => L(14 - (y - 8) * 0.318, y, 120 - (y - 8) * 0.318, y)).join('')}${L(53, 52, 53, 80)}${L(30, 80, 76, 80)}`,
    [pt('dc', 53, 80, 'S', [EL], { req: 1 })], { fam: 'pv', tag: 'PV', unit: 'PV' });
  D('pv_tracker', 'so', 'آرایه با ردیاب', 'Tracked PV array', 130, 90, `${G([[14, 8], [120, 8], [106, 48], [0, 48]])}${[1, 2, 3, 4, 5].map(i => L(14 - i * 2.3 + i * 17.7, 8, i * 17.7 - 2.3, 48)).join('')}${P('M60 56a24 24 0 0 0 40 0', 'n')}${L(53, 48, 53, 90)}`, [pt('dc', 53, 90, 'S', [EL], { req: 1 })], { fam: 'pv', tag: 'PVT', unit: 'PV' });
  D('combiner', 'so', 'جعبهٔ ترکیب DC', 'DC combiner box', 70, 56, `${R(6, 12, 58, 34, 3)}${T(35, 29, 'CB', 11)}${L(20, 0, 20, 12)}${L(50, 0, 50, 12)}${L(35, 46, 35, 56)}`, [pt('i1', 20, 0, 'N', [EL], { req: 1 }), pt('i2', 50, 0, 'N', [EL]), pt('out', 35, 56, 'S', [EL], { req: 1 })], { fam: 'sw', tag: 'CMB' });
  D('inverter', 'so', 'اینورتر', 'Inverter', 70, 70, `${R(6, 6, 58, 58, 3)}${L(6, 64, 64, 6, 'n')}${T(22, 20, '=', 14)}${P('M38 50q4-8 8 0t8 0', 'n')}${L(0, 35, 6, 35)}${L(64, 35, 70, 35)}`, [pt('dc', 0, 35, 'W', [EL], { req: 1 }), pt('ac', 70, 35, 'E', [EL], { req: 1 })], { fam: 'inv', tag: 'INV' });
  D('bess', 'so', 'ذخیره‌ساز باتری (BESS)', 'Battery storage (BESS)', 110, 64, `${R(6, 10, 98, 44, 3)}${[1, 2, 3, 4, 5].map(i => R(10 + (i - 1) * 19, 16, 15, 32, 1, 'n')).join('')}${L(0, 32, 6, 32)}${L(104, 32, 110, 32)}`, [pt('ac', 110, 32, 'E', [EL], { req: 1 }), pt('dc', 0, 32, 'W', [EL])], { fam: 'bess', tag: 'BESS' });
  D('csp_trough', 'so', 'میدان خورشیدی حرارتی', 'Solar thermal field', 140, 70, `${P('M10 50q60-70 120 0', 'n th')}${L(10, 54, 130, 54, 'n')}${L(70, 18, 70, 52, 'n d')}${C(70, 22, 5, 'a')}${L(0, 54, 10, 54)}${L(130, 54, 140, 54)}`, [pt('in', 0, 54, 'W', [ANY], { req: 1 }), pt('out', 140, 54, 'E', [ANY], { req: 1 })], { fam: 'hx', tag: 'CSP', bal: 'medium' });

  // =============================================================== instruments & meters (ISA 5.1 bubbles)
  const bubble = (letters, mount) => {
    const out = C(18, 18, 15) + (mount === 'p' ? L(3, 18, 33, 18) : '') + (mount === 'c' ? R(5, 5, 26, 26, 0, 'n') : '');
    const l = letters.length > 3 ? letters.slice(0, 3) : letters;
    return out + (mount === 'p' ? T(18, 11, l, 9) : T(18, 18, l, l.length > 2 ? 8 : 10)) + (mount === 'p' ? T(18, 25, '101', 7) : '');
  };
  const INST = [
    ['ft', 'FT', 'ترانسمیتر دبی', 'Flow transmitter', 'FT', 'kg/s'], ['fi', 'FI', 'نشان‌دهندهٔ دبی', 'Flow indicator', 'FI', ''], ['fic', 'FIC', 'کنترلر دبی', 'Flow controller', 'FIC', ''], ['fq', 'FQ', 'مجموع‌کنندهٔ دبی', 'Flow totaliser', 'FQ', 'm³'],
    ['pt', 'PT', 'ترانسمیتر فشار', 'Pressure transmitter', 'PT', 'bar'], ['pi', 'PI', 'نشان‌دهندهٔ فشار (محلی)', 'Pressure gauge', 'PI', 'bar'], ['pic', 'PIC', 'کنترلر فشار', 'Pressure controller', 'PIC', ''], ['pdt', 'PDT', 'ترانسمیتر فشار تفاضلی', 'Differential-pressure transmitter', 'PDT', 'kPa'],
    ['tt', 'TT', 'ترانسمیتر دما', 'Temperature transmitter', 'TT', '°C'], ['ti', 'TI', 'نشان‌دهندهٔ دما (محلی)', 'Temperature gauge', 'TI', '°C'], ['tic', 'TIC', 'کنترلر دما', 'Temperature controller', 'TIC', ''], ['te', 'TE', 'سنسور دما (RTD/ترموکوپل)', 'Temperature element (RTD/TC)', 'TE', '°C'],
    ['lt', 'LT', 'ترانسمیتر تراز', 'Level transmitter', 'LT', '%'], ['li', 'LI', 'نشان‌دهندهٔ تراز', 'Level indicator', 'LI', '%'], ['lic', 'LIC', 'کنترلر تراز', 'Level controller', 'LIC', ''], ['lsh', 'LSH', 'کلید تراز بالا', 'Level switch high', 'LSH', ''], ['lsl', 'LSL', 'کلید تراز پایین', 'Level switch low', 'LSL', ''],
    ['at', 'AT', 'آنالایزر', 'Analyser', 'AT', ''], ['at_o2', 'O₂', 'آنالایزر اکسیژن', 'O₂ analyser', 'AT', '%'], ['at_nox', 'NOx', 'آنالایزر NOx', 'NOx analyser', 'AT', 'ppm'], ['at_co', 'CO', 'آنالایزر CO', 'CO analyser', 'AT', 'ppm'], ['at_ph', 'pH', 'pH متر', 'pH analyser', 'AT', 'pH'],
    ['at_cond', 'AC', 'هدایت‌سنج', 'Conductivity analyser', 'AT', 'µS/cm'], ['at_turb', 'TU', 'کدورت‌سنج', 'Turbidity analyser', 'AT', 'NTU'], ['at_cems', 'CEM', 'CEMS (پایش پیوستهٔ انتشار)', 'CEMS', 'AT', ''],
    ['st', 'ST', 'سرعت‌سنج', 'Speed transmitter', 'ST', 'rpm'], ['vt', 'VT', 'ارتعاش‌سنج', 'Vibration transmitter', 'VT', 'mm/s'], ['jt', 'JT', 'ترانسمیتر توان', 'Power transmitter', 'JT', 'kW'], ['ii', 'II', 'آمپرمتر', 'Current indicator', 'II', 'A'], ['ei', 'EI', 'ولتمتر', 'Voltage indicator', 'EI', 'V'],
    ['zt', 'ZT', 'ترانسمیتر موقعیت', 'Position transmitter', 'ZT', '%'], ['qt', 'QT', 'پیرانومتر / تابش‌سنج', 'Pyranometer', 'QT', 'W/m²'], ['wt_', 'WT', 'لودسل / وزن', 'Weight transmitter', 'WT', 'kg'], ['hs', 'HS', 'کلید دستی', 'Hand switch', 'HS', ''],
  ];
  const mounts = { f: ['', 'محلی', 'field'], p: ['_p', 'اتاق کنترل', 'control room'], c: ['_c', 'DCS', 'DCS'] };
  for (const [key, letters, fa, en, tag, unit] of INST) for (const m of ['f', 'p', 'c']) {
    if (m !== 'f' && !/t$|ic$|^at|^fq|^fi$|^pi$|^ti$|^li$/.test(key) && !['ft', 'pt', 'tt', 'lt'].includes(key)) continue;
    D('i_' + key + mounts[m][0], 'inst', `${fa} (${mounts[m][1]})`, `${en} (${mounts[m][2]})`, 36, 36, bubble(letters, m) + L(18, 33, 18, 36),
      [pt('s1', 18, 0, 'N', [SI]), pt('s2', 18, 36, 'S', [SI])], { fam: 'inst', tag, inst: { letters, mount: m, unit }, bal: '' });
  }
  const meter = (k, fa, en, lab, inner) => D(k, 'inst', fa, en, 46, 54, `${L(0, 40, 46, 40, 'th')}${R(10, 34, 26, 12, 2)}${inner || ''}${L(23, 34, 23, 24, 'n')}${C(23, 14, 10)}${T(23, 14, lab, 8)}`,
    [pt('in', 0, 40, 'W', [ANY], { req: 1 }), pt('out', 46, 40, 'E', [ANY], { req: 1 })], { fam: 'inst', tag: 'FT', inline: 1, inlet: 'in', outlet: 'out', bal: 'all' });
  meter('m_coriolis', 'فلومتر کوریولیس', 'Coriolis flow meter', 'FT', P('M14 40q9-12 18 0', 'n'));
  meter('m_mag', 'فلومتر مغناطیسی', 'Electromagnetic flow meter', 'FT', `${L(23, 34, 23, 46, 'n d')}`);
  meter('m_ultra', 'فلومتر آلتراسونیک', 'Ultrasonic flow meter', 'FT', `${L(14, 46, 32, 34, 'n d')}`);
  meter('m_vortex', 'فلومتر ورتکس', 'Vortex flow meter', 'FT', `${G([[20, 34], [26, 34], [23, 44]])}`);
  meter('m_turbine', 'فلومتر توربینی (گاز)', 'Turbine gas meter', 'FQ', `${P('M17 38l12 4M17 42l12-4', 'n')}`);
  meter('m_orifice', 'اریفیس با ترانسمیتر', 'Orifice with transmitter', 'FT', `${L(20, 28, 20, 52, 'th')}${L(26, 28, 26, 52, 'th')}`);
  D('fe_orifice', 'inst', 'صفحهٔ اریفیس (FE)', 'Orifice plate (FE)', 26, 30, `${L(0, 15, 26, 15, 'th')}${L(10, 3, 10, 27, 'th')}${L(16, 3, 16, 27, 'th')}`, [pt('in', 0, 15, 'W', [ANY]), pt('out', 26, 15, 'E', [ANY])], { fam: 'inst', tag: 'FE', inline: 1, bal: 'all' });
  D('fe_venturi', 'inst', 'ونتوری (FE)', 'Venturi (FE)', 50, 30, `${P('M2 6L18 12V18L2 24M2 6V24M48 6L32 12V18L48 24M48 6V24M18 12H32M18 18H32', 'n')}${L(0, 15, 2, 15)}${L(48, 15, 50, 15)}`, [pt('in', 0, 15, 'W', [ANY]), pt('out', 50, 15, 'E', [ANY])], { fam: 'inst', tag: 'FE', inline: 1, bal: 'all' });
  D('weather', 'inst', 'ایستگاه هواشناسی', 'Weather station', 60, 70, `${L(30, 70, 30, 24)}${C(30, 18, 8, 'a')}${P('M30 36h-14M30 36h14', 'n')}${C(16, 36, 4)}${C(44, 36, 4)}${P('M22 54l8-6l8 6', 'n')}`, [pt('s', 30, 70, 'S', [SI])], { fam: 'inst', tag: 'WS', free: 1, bal: '' });
  D('cems_cabinet', 'inst', 'کابین CEMS', 'CEMS cabinet', 60, 60, `${R(6, 6, 48, 48, 3)}${T(30, 22, 'CEMS', 9)}${P('M14 40q8-8 16 0t16 0', 'n')}${L(30, 54, 30, 60)}`, [pt('s', 30, 60, 'S', [SI])], { fam: 'inst', tag: 'CEMS', free: 1, bal: '' });
  D('controller', 'inst', 'کنترلر / PLC', 'Controller / PLC', 70, 40, `${R(6, 6, 58, 28, 3)}${T(35, 20, 'PLC', 11)}${L(0, 20, 6, 20)}${L(64, 20, 70, 20)}`, [pt('in', 0, 20, 'W', [SI]), pt('out', 70, 20, 'E', [SI])], { fam: 'gen', tag: 'PLC', free: 1, bal: '' });
  D('sample_pt', 'inst', 'نقطهٔ نمونه‌برداری', 'Sample point', 28, 28, `${C(14, 14, 10)}${T(14, 14, 'SP', 8)}${L(14, 24, 14, 28)}`, [pt('s', 14, 28, 'S', [ANY])], { tag: 'SP', free: 1, bal: '' });

  // =============================================================== boundaries & connectors
  D('junction', 'bd', 'اتصال سه‌راهی (نقطه)', 'Junction (tee)', 10, 10, `${C(5, 5, 3.2, 'k')}`, [pt('n', 5, 0, 'N'), pt('e', 10, 5, 'E'), pt('s', 5, 10, 'S'), pt('w', 0, 5, 'W')], { tag: '', bal: 'all', free: 1, tiny: 1 });
  D('cc_block', 'bd', 'بلوک سیکل ترکیبی (تحلیل)', 'Combined-cycle block (analysis)', 150, 44, `${R(2, 2, 146, 40, 6)}${T(75, 24, 'CC', 14)}`, [], { tag: 'CC', bal: '', free: 1, unit: 'CC' });
  D('src', 'bd', 'مبدأ جریان', 'Flow source', 60, 26, `${P('M4 4H40L56 13L40 22H4Z')}${T(22, 13, 'IN', 9)}`, [pt('out', 56, 13, 'E', [ANY], { req: 1 })], { tag: 'SRC', bal: '' });
  D('snk', 'bd', 'مقصد جریان', 'Flow sink', 60, 26, `${P('M4 13L20 4H56V22H20Z')}${T(36, 13, 'OUT', 9)}`, [pt('in', 4, 13, 'W', [ANY], { req: 1 })], { tag: 'SNK', bal: '' });
  D('offpage', 'bd', 'اتصال بین‌صفحه', 'Off-page connector', 56, 30, `${G([[4, 4], [38, 4], [52, 15], [38, 26], [4, 26]])}${T(24, 15, 'A-1', 10)}`, [pt('l', 4, 15, 'W', [ANY]), pt('r', 52, 15, 'E', [ANY])], { tag: '', bal: '', free: 1 });
  D('atmosphere', 'bd', 'اتمسفر', 'Atmosphere', 80, 50, `${P('M16 38q-12 0-12-10t12-10q2-12 16-12t16 12q14 0 14 10t-14 10Z')}${L(40, 38, 40, 50)}`, [pt('in', 40, 50, 'S', [FL, A, ANY])], { tag: '', bal: '', free: 1 });
  D('gas_grid', 'bd', 'شبکهٔ گاز', 'Gas supply', 80, 56, `${R(6, 8, 56, 40, 4)}${T(34, 28, 'NG', 14)}${L(62, 28, 80, 28)}`, [pt('out', 80, 28, 'E', [FG], { req: 1 })], { tag: 'NG', bal: '' });
  D('water_source', 'bd', 'منبع آب', 'Water source', 80, 56, `${R(6, 8, 56, 40, 4)}${P('M12 28q6-6 12 0t12 0t12 0M12 38q6-6 12 0t12 0t12 0', 'n a')}${L(62, 28, 80, 28)}`, [pt('out', 80, 28, 'E', [RW, CW], { req: 1 })], { tag: 'WS', bal: '' });
  D('tie_in', 'bd', 'نقطهٔ اتصال (Tie-in)', 'Tie-in point', 40, 40, `${C(20, 20, 14)}${T(20, 20, 'TP', 10)}`, [pt('w', 0, 20, 'W', [ANY]), pt('e', 40, 20, 'E', [ANY]), pt('n', 20, 0, 'N', [ANY]), pt('s', 20, 40, 'S', [ANY])], { tag: 'TP', bal: 'all' });

  // =============================================================== annotation (drawn by the editor from node props)
  const AN = (k, fa, en, w, h) => D(k, 'annot', fa, en, w, h, '', [], { special: k, fam: 'gen', props: [] });
  AN('text', 'متن', 'Text', 120, 26); AN('note', 'یادداشت', 'Note', 160, 80); AN('zone', 'محدوده / مرز', 'Zone / battery limit', 360, 220); AN('titleblock', 'جدول مشخصات نقشه', 'Title block', 360, 90);
  AN('legend', 'راهنمای خطوط', 'Line legend', 200, 260); AN('streamtable', 'جدول جریان‌ها', 'Stream table', 520, 200);

  const byKey = {}; for (const d of LIST) { if (byKey[d.k]) throw new Error('duplicate symbol ' + d.k); byKey[d.k] = d; }
  return { LIST, byKey, CAT, FAM, COMMON, ANY };
});

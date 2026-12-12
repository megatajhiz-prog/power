/* PFD Studio UI strings. fa is the default of this prototype; both tables must have the same keys (tested). */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.I18n = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const en = {
    app: 'PFD Studio', file: 'File', edit: 'Edit', view: 'View', newFrom: 'New from template', open: 'Open…', save: 'Save file', exportSvg: 'Export SVG', exportPng: 'Export PNG', print: 'Print / PDF',
    undo: 'Undo', redo: 'Redo', del: 'Delete', dup: 'Duplicate', copy: 'Copy', paste: 'Paste', selectAll: 'Select all', rotate: 'Rotate', flip: 'Flip', front: 'Bring to front', back: 'Send to back',
    zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit', zoom100: '100 %', grid: 'Grid', snap: 'Snap', minimap: 'Minimap', flowAnim: 'Flow animation', theme: 'Theme', lang: 'English / فارسی',
    toolSelect: 'Select (V)', toolPipe: 'Line (P)', toolText: 'Text (T)', toolPan: 'Pan (H)', medium: 'Medium of new lines',
    search: 'Search equipment…', palette: 'Equipment bank', items: 'items', clickToPlace: 'Click on the sheet to place; Esc cancels.',
    props: 'Properties', data: 'Data', model: 'Model', nothing: 'Nothing selected. Document settings:', docName: 'Name', sheetW: 'Sheet width', sheetH: 'Sheet height', gridSize: 'Grid',
    tag: 'Tag', name: 'Description', rot: 'Rotation', w: 'Width', h: 'Height', notes: 'Notes', tech: 'Technical data', custom: 'Extra data', addRow: 'Add row', key: 'Name', value: 'Value', unit: 'Unit',
    bindings: 'Data bindings', addBinding: 'Add binding', bTag: 'Data tag', bLabel: 'Label', bUnit: 'Unit', bManual: 'Manual value', bNominal: 'Nominal', bShow: 'Show', limits: 'Limits', ll: 'LL', l: 'L', h_: 'H', hh: 'HH',
    pipe: 'Line', medium_: 'Medium', stream: 'Stream no.', label: 'Label', cond: 'Stream conditions', temp: 'T (°C)', press: 'P (bar)', flow: 'Flow (kg/s)', enth: 'h (kJ/kg)', comp: 'Composition', resetRoute: 'Reset route', reverse: 'Reverse direction',
    align: 'Align', distribute: 'Distribute', left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom', hcenter: 'Centre H', vcenter: 'Centre V', distH: 'Spread horizontally', distV: 'Spread vertically',
    validation: 'Checks', noIssues: 'No problems found.', streams: 'Stream table', titleBlock: 'Title block', project: 'Project', drawing: 'Drawing no.', rev: 'Rev.', date: 'Date', by: 'Drawn by', plant: 'Plant',
    versions: 'Versions', saveVersion: 'Save version', restore: 'Restore', versionNote: 'Note (optional)', noVersions: 'No saved versions.', autosave: 'Autosaved in this browser',
    importData: 'Import data', pasteCsv: 'Paste CSV', loadApi: 'Load API result', demoData: 'Demo data', clearData: 'Clear data', play: 'Play', pause: 'Pause', speed: 'Speed', live: 'Manual values', noData: 'No time series loaded.',
    csvHelp: 'First column = time, other columns = data tags. Separators , ; or Tab.', apply: 'Apply', cancel: 'Cancel', rows: 'rows', tagsN: 'tags', skipped: 'rows skipped',
    status_ok: 'Normal', status_warn: 'Warning', status_crit: 'Critical', status_stale: 'No data', trend: 'Trend', stats: 'Min / mean / max',
    dropHere: 'Drop equipment here', fileError: 'Could not open the file', saved: 'Saved', copied: 'Copied', unitHint: 'Units are SI as entered; nothing is converted.',
    tplGt: 'Gas turbine (simple cycle)', tplCc: 'Combined cycle 1×1', tplSt: 'Steam power plant', tplPv: 'Solar PV plant', tplWater: 'Water & effluent', tplEmpty: 'Empty sheet', tplDg: 'Diesel generator plant',
    legend: 'Line legend', selected: 'selected', zoom: 'Zoom', issues: 'issues', fitSheet: 'Fit sheet', exportJson: 'Export JSON', hostTip: 'Drop instruments on a line or equipment to attach them.',
    err: 'Error', warn: 'Warning', info: 'Info', go: 'Go to', unknownTag: 'Tag not in data', mass: 'Mass balance',
  };
  const fa = {
    app: 'PFD Studio', file: 'فایل', edit: 'ویرایش', view: 'نما', newFrom: 'جدید از قالب', open: 'باز کردن…', save: 'ذخیرهٔ فایل', exportSvg: 'خروجی SVG', exportPng: 'خروجی PNG', print: 'چاپ / PDF',
    undo: 'واگرد', redo: 'ازنو', del: 'حذف', dup: 'تکثیر', copy: 'کپی', paste: 'چسباندن', selectAll: 'انتخاب همه', rotate: 'چرخش', flip: 'قرینه', front: 'به جلو', back: 'به عقب',
    zoomIn: 'بزرگ‌نمایی', zoomOut: 'کوچک‌نمایی', fit: 'متناسب', zoom100: '۱۰۰٪', grid: 'شبکه', snap: 'چسبیدن', minimap: 'نقشهٔ کوچک', flowAnim: 'انیمیشن جریان', theme: 'پوسته', lang: 'English / فارسی',
    toolSelect: 'انتخاب (V)', toolPipe: 'خط (P)', toolText: 'متن (T)', toolPan: 'جابه‌جایی (H)', medium: 'سیال خطوط جدید',
    search: 'جست‌وجوی تجهیز…', palette: 'بانک تجهیزات', items: 'مورد', clickToPlace: 'برای قرار دادن روی صفحه کلیک کنید؛ Esc لغو می‌کند.',
    props: 'خواص', data: 'داده', model: 'مدل', nothing: 'چیزی انتخاب نشده. تنظیمات سند:', docName: 'نام', sheetW: 'عرض صفحه', sheetH: 'ارتفاع صفحه', gridSize: 'شبکه',
    tag: 'تگ', name: 'شرح', rot: 'چرخش', w: 'عرض', h: 'ارتفاع', notes: 'یادداشت', tech: 'اطلاعات فنی', custom: 'دادهٔ اضافه', addRow: 'افزودن ردیف', key: 'نام', value: 'مقدار', unit: 'یکا',
    bindings: 'اتصال داده', addBinding: 'افزودن اتصال', bTag: 'تگ داده', bLabel: 'برچسب', bUnit: 'یکا', bManual: 'مقدار دستی', bNominal: 'مقدار نامی', bShow: 'نمایش', limits: 'حدود هشدار', ll: 'LL', l: 'L', h_: 'H', hh: 'HH',
    pipe: 'خط', medium_: 'سیال', stream: 'شمارهٔ جریان', label: 'برچسب', cond: 'شرایط جریان', temp: 'دما (°C)', press: 'فشار (bar)', flow: 'دبی (kg/s)', enth: 'آنتالپی (kJ/kg)', comp: 'ترکیب', resetRoute: 'بازنشانی مسیر', reverse: 'معکوس‌کردن جهت',
    align: 'تراز', distribute: 'توزیع', left: 'چپ', right: 'راست', top: 'بالا', bottom: 'پایین', hcenter: 'مرکز افقی', vcenter: 'مرکز عمودی', distH: 'توزیع افقی', distV: 'توزیع عمودی',
    validation: 'بررسی‌ها', noIssues: 'مشکلی یافت نشد.', streams: 'جدول جریان‌ها', titleBlock: 'جدول مشخصات نقشه', project: 'پروژه', drawing: 'شمارهٔ نقشه', rev: 'ویرایش', date: 'تاریخ', by: 'ترسیم', plant: 'نیروگاه',
    versions: 'نسخه‌ها', saveVersion: 'ثبت نسخه', restore: 'بازگردانی', versionNote: 'یادداشت (اختیاری)', noVersions: 'نسخه‌ای ثبت نشده.', autosave: 'در همین مرورگر خودکار ذخیره می‌شود',
    importData: 'ورود داده', pasteCsv: 'چسباندن CSV', loadApi: 'بارگذاری نتیجهٔ API', demoData: 'داده نمونه', clearData: 'پاک کردن داده', play: 'پخش', pause: 'توقف', speed: 'سرعت', live: 'مقادیر دستی', noData: 'سری زمانی بارگذاری نشده.',
    csvHelp: 'ستون اول = زمان، بقیه = تگ‌های داده. جداکنندهٔ , یا ; یا Tab.', apply: 'اعمال', cancel: 'انصراف', rows: 'سطر', tagsN: 'تگ', skipped: 'سطر ردشد',
    status_ok: 'عادی', status_warn: 'هشدار', status_crit: 'بحرانی', status_stale: 'بدون داده', trend: 'روند', stats: 'کمینه / میانگین / بیشینه',
    dropHere: 'تجهیز را اینجا رها کنید', fileError: 'فایل باز نشد', saved: 'ذخیره شد', copied: 'کپی شد', unitHint: 'یکاها SI و همان‌طور که وارد می‌شوند؛ تبدیلی انجام نمی‌شود.',
    tplGt: 'توربین گاز (سیکل ساده)', tplCc: 'سیکل ترکیبی ۱×۱', tplSt: 'نیروگاه بخار', tplPv: 'نیروگاه خورشیدی', tplWater: 'آب و پساب', tplEmpty: 'صفحهٔ خالی', tplDg: 'نیروگاه دیزل ژنراتور',
    legend: 'راهنمای خطوط', selected: 'انتخاب‌شده', zoom: 'بزرگ‌نمایی', issues: 'مورد', fitSheet: 'کل صفحه', exportJson: 'خروجی JSON', hostTip: 'ابزار دقیق را روی خط یا تجهیز رها کنید تا متصل شود.',
    err: 'خطا', warn: 'هشدار', info: 'اطلاع', go: 'برو به', unknownTag: 'تگ در داده نیست', mass: 'موازنهٔ جرم',
  };
  return { en, fa };
});

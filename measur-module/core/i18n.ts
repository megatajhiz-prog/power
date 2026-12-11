export type Lang = 'en' | 'fa';
export const DEFAULT_LANG: Lang = 'en';
export const RTL: Record<Lang, boolean> = { en: false, fa: true };

/** UI strings. English is the default and the source of truth; the Persian table must have exactly the same keys (checked by a test). */
export const EN = {
  'module.title': 'Power Plant Efficiency',
  'tab.baseline': 'Baseline', 'tab.analysis': 'Analysis', 'tab.emissions': 'Emissions', 'tab.effluent': 'Effluent', 'tab.pfd': 'PFD', 'tab.report': 'Report',
  'data.import': 'Import data', 'data.manual': 'Manual', 'data.excel': 'Excel / CSV', 'data.online': 'Plant connection',
  'unit.type': 'Unit type', 'reference.title': 'Reference values', 'reference.required': 'Required', 'reference.defaultNote': 'Left empty, the module default is used.',
  'run.analysis': 'Run analysis', 'run.running': 'Analysing…', 'run.build': 'Build request',
  'engine.unreachable': 'The analysis service is not reachable. Start it with: python -m powerplant.api --serve 8080',
  'result.summary': 'Indices', 'result.gap': 'Gap and improvement potential', 'result.uncertainty': 'Uncertainty', 'result.warnings': 'Warnings', 'result.noResult': 'No result',
  'persist.export': 'Export backup', 'persist.import': 'Import backup', 'persist.replace': 'Replace existing', 'persist.keepBoth': 'Keep both',
  'persist.newer': 'This file was made by a newer version and cannot be imported.',
  'lang.label': 'Language',
  'data.datasets': 'Datasets', 'data.none': 'No data yet. Add a dataset below.', 'data.active': 'Used for analysis', 'data.delete': 'Delete', 'data.save': 'Save dataset', 'data.name': 'Dataset name',
  'data.file': 'Choose file (.xlsx, .xls, .csv)', 'data.paste': 'Or paste CSV text', 'data.timeColumn': 'Time column', 'data.mapping': 'Column mapping', 'data.ignore': '— ignore —',
  'data.from': 'From', 'data.to': 'To', 'data.rangeHint': 'Leave empty for the full range. A date alone includes that whole day.',
  'data.rows': 'Rows', 'data.span': 'Time span', 'data.step': 'Typical step (s)', 'data.irregular': 'The time step is irregular.', 'data.missing': 'Missing', 'data.min': 'Min', 'data.max': 'Max',
  'data.skipped': 'Rows skipped (unreadable time): {n}', 'data.duplicates': 'Duplicate times removed: {n}', 'data.sorted': 'Rows were re-ordered by time.',
  'data.saved': 'Saved.', 'data.parseError': 'Could not read the data: {msg}',
  'manual.start': 'First time', 'manual.step': 'Step (s)', 'manual.count': 'Rows', 'manual.columns': 'Variables', 'manual.generate': 'Create table', 'manual.error': 'Fix the marked cells.',
  'online.protocol': 'Protocol', 'online.endpoint': 'Endpoint', 'online.interval': 'Sampling interval (ms)', 'online.intervalHint': 'Default 1000 ms (1 s); any value of 100 ms or more.',
  'online.maxRows': 'Buffer size (rows)', 'online.points': 'Points', 'online.address': 'NodeId / topic', 'online.addPoint': 'Add point', 'online.start': 'Start', 'online.stop': 'Stop', 'online.clear': 'Clear buffer',
  'online.received': 'Received rows', 'online.dropped': 'Dropped (buffer full)', 'online.noBridge': 'Live connection needs the desktop bridge (OPC UA and MQTT cannot run inside a browser tab). It is not available in this build; you can still save the settings.',
  'online.saveBuffer': 'Save buffer as dataset',
  'analysis.dataset': 'Dataset', 'analysis.noDataset': 'Add a dataset in the Baseline tab first.',
} as const;
export type MsgKey = keyof typeof EN;

export const FA: Record<MsgKey, string> = {
  'module.title': 'کارایی نیروگاه',
  'tab.baseline': 'خط مبنا', 'tab.analysis': 'تحلیل', 'tab.emissions': 'انتشار', 'tab.effluent': 'پساب', 'tab.pfd': 'نمودار PFD', 'tab.report': 'گزارش',
  'data.import': 'ورود داده', 'data.manual': 'دستی', 'data.excel': 'اکسل / CSV', 'data.online': 'اتصال به نیروگاه',
  'unit.type': 'نوع واحد', 'reference.title': 'مقادیر مرجع', 'reference.required': 'الزامی', 'reference.defaultNote': 'اگر خالی بماند، مقدار پیش‌فرض ماژول استفاده می‌شود.',
  'run.analysis': 'اجرای تحلیل', 'run.running': 'در حال تحلیل…', 'run.build': 'ساخت درخواست',
  'engine.unreachable': 'سرویس تحلیل در دسترس نیست. با این دستور اجرا کنید: python -m powerplant.api --serve 8080',
  'result.summary': 'شاخص‌ها', 'result.gap': 'شکاف و پتانسیل بهبود', 'result.uncertainty': 'عدم قطعیت', 'result.warnings': 'هشدارها', 'result.noResult': 'نتیجه‌ای نیست',
  'persist.export': 'خروجی پشتیبان', 'persist.import': 'بازیابی از پشتیبان', 'persist.replace': 'جایگزینی موارد موجود', 'persist.keepBoth': 'نگه داشتن هر دو',
  'persist.newer': 'این فایل با نسخهٔ جدیدتری ساخته شده و قابل بازیابی نیست.',
  'lang.label': 'زبان',
  'data.datasets': 'مجموعه‌داده‌ها', 'data.none': 'هنوز دادهای نیست. از پایین یک مجموعه‌داده اضافه کنید.', 'data.active': 'برای تحلیل استفاده شود', 'data.delete': 'حذف', 'data.save': 'ذخیرهٔ مجموعه‌داده', 'data.name': 'نام مجموعه‌داده',
  'data.file': 'انتخاب فایل (‎.xlsx, .xls, .csv)', 'data.paste': 'یا متن CSV را بچسبانید', 'data.timeColumn': 'ستون زمان', 'data.mapping': 'نگاشت ستون‌ها', 'data.ignore': '— نادیده —',
  'data.from': 'از', 'data.to': 'تا', 'data.rangeHint': 'خالی یعنی کل بازه. اگر فقط تاریخ بنویسید، همان روز کامل در نظر گرفته می‌شود.',
  'data.rows': 'تعداد سطر', 'data.span': 'بازهٔ زمانی', 'data.step': 'گام معمول (ثانیه)', 'data.irregular': 'گام زمانی نامنظم است.', 'data.missing': 'مقدار گم‌شده', 'data.min': 'کمینه', 'data.max': 'بیشینه',
  'data.skipped': 'سطرهای ردشده (زمان ناخوانا): {n}', 'data.duplicates': 'زمان‌های تکراری حذف‌شده: {n}', 'data.sorted': 'سطرها بر اساس زمان مرتب شدند.',
  'data.saved': 'ذخیره شد.', 'data.parseError': 'داده خوانده نشد: {msg}',
  'manual.start': 'زمان اول', 'manual.step': 'گام (ثانیه)', 'manual.count': 'تعداد سطر', 'manual.columns': 'متغیرها', 'manual.generate': 'ساخت جدول', 'manual.error': 'خانه‌های علامت‌دار را اصلاح کنید.',
  'online.protocol': 'پروتکل', 'online.endpoint': 'نشانی اتصال', 'online.interval': 'بازهٔ نمونه‌برداری (میلی‌ثانیه)', 'online.intervalHint': 'پیش‌فرض ۱۰۰۰ میلی‌ثانیه (۱ ثانیه)؛ هر مقدار ۱۰۰ میلی‌ثانیه یا بیشتر.',
  'online.maxRows': 'اندازهٔ بافر (سطر)', 'online.points': 'نقاط', 'online.address': 'NodeId / تاپیک', 'online.addPoint': 'افزودن نقطه', 'online.start': 'شروع', 'online.stop': 'توقف', 'online.clear': 'پاک کردن بافر',
  'online.received': 'سطرهای دریافتی', 'online.dropped': 'ازدست‌رفته (پر شدن بافر)', 'online.noBridge': 'اتصال زنده به پل دسکتاپ نیاز دارد (OPC UA و MQTT داخل تب مرورگر اجرا نمی‌شوند). این بخش در این نسخه فعال نیست؛ تنظیمات را می‌توانید ذخیره کنید.',
  'online.saveBuffer': 'ذخیرهٔ بافر به‌صورت مجموعه‌داده',
  'analysis.dataset': 'مجموعه‌داده', 'analysis.noDataset': 'ابتدا در تب خط مبنا یک مجموعه‌داده اضافه کنید.',
};

const TABLES: Record<Lang, Record<MsgKey, string>> = { en: EN, fa: FA };

export function t(lang: Lang, key: MsgKey, params: Record<string, string | number> = {}): string {
  const s = TABLES[lang]?.[key] ?? EN[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
}
export const dirOf = (lang: Lang): 'rtl' | 'ltr' => (RTL[lang] ? 'rtl' : 'ltr');

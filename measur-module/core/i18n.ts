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
};

const TABLES: Record<Lang, Record<MsgKey, string>> = { en: EN, fa: FA };

export function t(lang: Lang, key: MsgKey, params: Record<string, string | number> = {}): string {
  const s = TABLES[lang]?.[key] ?? EN[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
}
export const dirOf = (lang: Lang): 'rtl' | 'ltr' => (RTL[lang] ? 'rtl' : 'ltr');

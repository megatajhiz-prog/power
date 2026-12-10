import { Injectable, signal, computed } from '@angular/core';
import { DEFAULT_LANG, Lang, MsgKey, dirOf, t } from '../core/i18n';

const KEY = 'power-plant.lang';
@Injectable({ providedIn: 'root' })
export class LangService {
  readonly lang = signal<Lang>(this.load());
  readonly dir = computed(() => dirOf(this.lang()));
  private load(): Lang { try { const v = localStorage.getItem(KEY); return v === 'fa' || v === 'en' ? v : DEFAULT_LANG; } catch { return DEFAULT_LANG; } }
  set(l: Lang): void { this.lang.set(l); try { localStorage.setItem(KEY, l); } catch { /* storage unavailable: keep in memory */ } }
  tr(key: MsgKey, params?: Record<string, string | number>): string { return t(this.lang(), key, params); }
}

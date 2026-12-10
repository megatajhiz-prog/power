import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PlantStoreService } from './plant-store.service';
import { LangService } from './lang.service';
import { PlantRecord } from '../core/persistence-model';
import { POWER_PLANT_BASE } from './power-plant-routes';

@Component({
  selector: 'app-plant-list', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="container-fluid" [attr.dir]="lang.dir()">
    <h2>{{ lang.tr('module.title') }}</h2>
    <button class="btn btn-primary" (click)="create()">+</button>
    <button class="btn btn-secondary" (click)="export()">{{ lang.tr('persist.export') }}</button>
    <label class="btn btn-secondary">{{ lang.tr('persist.import') }}
      <input type="file" accept=".json" hidden (change)="import($event)"></label>
    <select [value]="lang.lang()" (change)="lang.set($any($event.target).value)" [attr.aria-label]="lang.tr('lang.label')">
      <option value="en">English</option><option value="fa">فارسی</option></select>
    @if (message()) { <p role="status">{{ message() }}</p> }
    <ul>@for (p of plants(); track p.id) { <li><a (click)="open(p)" href="javascript:void(0)">{{ p.name }}</a></li> }</ul>
  </div>`,
})
export class PlantListComponent {
  private store = inject(PlantStoreService);
  private router = inject(Router);
  readonly lang = inject(LangService);
  readonly plants = signal<PlantRecord[]>([]);
  readonly message = signal('');
  constructor() { void this.refresh(); }
  private async refresh() { this.plants.set(await this.store.listPlants()); }
  async create() {
    const p: PlantRecord = { id: this.store.newId(), name: 'Plant ' + (this.plants().length + 1), kind: 'efficiency', form: {}, updatedAt: '' };
    await this.store.savePlant(p); this.open(p);
  }
  open(p: PlantRecord) { this.router.navigate([POWER_PLANT_BASE, p.id, 'baseline']); }
  async export() {
    const blob = new Blob([JSON.stringify(await this.store.exportBundle(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'power-plant-backup.ppee.json'; a.click(); URL.revokeObjectURL(a.href);
  }
  async import(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0]; if (!f) return;
    let raw: unknown; try { raw = JSON.parse(await f.text()); } catch { this.message.set('Not a JSON file'); return; }
    const r = await this.store.importBundle(raw, 'keep-both');
    this.message.set(r.ok ? `${r.plants}` : r.errors.join('; ')); await this.refresh();
  }
}

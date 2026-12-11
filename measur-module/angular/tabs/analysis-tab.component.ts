import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LangService } from '../lang.service';
import { PlantStoreService } from '../plant-store.service';
import { POWER_PLANT_ENGINE } from '../engine.token';
import { EngineError } from '../../core/engine';
import { AnalysisResponse, Periods, Schema, UnitType } from '../../core/types';
import { EfficiencyForm, buildEfficiencyRequest, gate } from '../../core/request-builder';
import { SeriesPayload } from '../../core/types';
import { DatasetRecord } from '../../core/persistence-model';

const EMPTY: EfficiencyForm = { unit: 'GT', reference: {}, statics: {}, prices: {}, steady: 'auto', extra: {}, periods: '' };

@Component({
  selector: 'app-analysis-tab', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div [attr.dir]="lang.dir()">
  @if (schema(); as sc) {
    <label>{{ lang.tr('unit.type') }}
      <select [value]="form().unit" (change)="setUnit($any($event.target).value)">
        @for (u of unitKeys(); track u) { <option [value]="u">{{ sc[u].label }} ({{ u }})</option> }</select></label>

    <label>{{ lang.tr('analysis.dataset') }}
      <select [value]="form().datasetId ?? ''" (change)="pickDataset($any($event.target).value)">
        <option value=""></option>
        @for (d of datasets(); track d.id) { <option [value]="d.id">{{ d.name }} ({{ d.series.rows.length }})</option> }</select></label>
    @if (!datasets().length) { <p class="text-muted">{{ lang.tr('analysis.noDataset') }}</p> }

    <h4>{{ lang.tr('reference.title') }}</h4>
    <p class="text-muted">{{ lang.tr('reference.defaultNote') }}</p>
    @for (f of sc[form().unit].reference; track f.name) {
      <label style="display:block">{{ f.name }}@if (f.required) { <b> * </b> } <small>{{ f.help }}</small>
        <input style="direction:ltr" [value]="refValue(f.name)" [placeholder]="f.default == null ? '' : '' + f.default"
               (input)="setRef(f.name, f.kind, $any($event.target).value)"></label>
    }
    @for (c of gateState().missingConstants.concat(constantsShown()); track c) {
      <label style="display:block">{{ c }} <input style="direction:ltr" [value]="form().statics[c] ?? ''" (input)="setStatic(c, $any($event.target).value)"></label>
    }
    <label>Periods <select [value]="form().periods" (change)="patch({ periods: $any($event.target).value })">
      <option value="">—</option><option value="day">day</option><option value="month">month</option><option value="year">year</option></select></label>

    @if (gateState().blocked) { <p class="text-warning">{{ missingText() }}</p> }
    <button class="btn btn-primary" [disabled]="gateState().blocked || busy() || !series()" (click)="run()">{{ busy() ? lang.tr('run.running') : lang.tr('run.analysis') }}</button>
    @if (error()) { <p class="text-danger" role="alert">{{ error() }}</p> }
    @if (result(); as r) {
      @if (!r.ok) { <p class="text-danger">{{ r.error }}</p> } @else {
        <h4>{{ lang.tr('result.summary') }}</h4>
        <table>@for (kv of entries(r.summary); track kv[0]) { <tr><td>{{ kv[0] }}</td><td style="direction:ltr">{{ kv[1] }}</td></tr> }</table>
        <h4>{{ lang.tr('result.gap') }}</h4>
        <table>@for (kv of entries(r.gap); track kv[0]) { <tr><td>{{ kv[0] }}</td><td style="direction:ltr">{{ kv[1] }}</td></tr> }</table>
      }
    }
  } @else { <p>…</p> @if (error()) { <p class="text-danger" role="alert">{{ error() }}</p> } }
  </div>`,
})
export class AnalysisTabComponent {
  readonly lang = inject(LangService);
  private engine = inject(POWER_PLANT_ENGINE);
  private store = inject(PlantStoreService);
  private plantId = inject(ActivatedRoute).parent!.snapshot.paramMap.get('plantId')!;

  readonly schema = signal<Schema | null>(null);
  readonly form = signal<EfficiencyForm>({ ...EMPTY });
  readonly datasets = signal<DatasetRecord[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly result = signal<AnalysisResponse | null>(null);

  readonly unitKeys = computed(() => Object.keys(this.schema() ?? {}) as UnitType[]);
  /** The chosen dataset's series, restricted to columns that exist in the current unit's catalogue. */
  readonly series = computed<SeriesPayload | null>(() => {
    const d = this.datasets().find(x => x.id === this.form().datasetId);
    const sc = this.schema(); if (!d || !sc) return null;
    const names = new Set(sc[this.form().unit].variables.map(v => v.name));
    const keep = d.series.columns.map((c, i) => (i === 0 || names.has(c) ? i : -1)).filter(i => i >= 0);
    return { columns: keep.map(i => d.series.columns[i]), rows: d.series.rows.map(r => keep.map(i => r[i])) };
  });
  readonly gateState = computed(() => {
    const sc = this.schema(), s = this.series();
    return sc && s ? gate(sc[this.form().unit], this.form(), s.columns.slice(1))
      : { missingColumns: [], missingConstants: [], missingReference: [], blocked: true };
  });
  readonly constantsShown = computed(() => []);

  constructor() {
    this.engine.schema().then(s => this.schema.set(s), e => this.error.set(e instanceof EngineError ? this.lang.tr('engine.unreachable') : String(e)));
    void this.load();
  }
  private async load() {
    const p = await this.store.getPlant(this.plantId);
    if (p) this.form.set({ ...EMPTY, ...(p.form as Partial<EfficiencyForm>) });
    this.datasets.set(await this.store.listDatasets(this.plantId));
  }
  pickDataset(id: string) { this.patch({ datasetId: id || undefined }); }
  missingText() { const g = this.gateState(); return [...g.missingColumns, ...g.missingConstants, ...g.missingReference].join(', '); }
  entries(o: Record<string, unknown> | undefined) { return Object.entries(o ?? {}); }
  refValue(n: string) { const v = this.form().reference[n]; return Array.isArray(v) ? v.join(',') : (v ?? ''); }

  patch(p: Partial<EfficiencyForm>) { this.form.update(f => ({ ...f, ...p })); void this.persist(); }
  setUnit(u: UnitType) {
    this.patch({ unit: u, reference: {}, statics: {} });
  }
  setRef(name: string, kind: string, value: string) {
    this.patch({ reference: { ...this.form().reference, [name]: kind === 'range' ? value.split(',').map(x => x.trim()) : value } });
  }
  setStatic(name: string, value: string) { this.patch({ statics: { ...this.form().statics, [name]: value } }); }
  async run() {
    const sc = this.schema(), s = this.series(); if (!sc || !s) return;
    const b = buildEfficiencyRequest(sc, this.form(), s);
    if (!b.request) { this.error.set(b.errors.join('; ')); return; }
    this.busy.set(true); this.error.set('');
    try { this.result.set(await this.engine.analyze(b.request)); }
    catch (e) { this.error.set(e instanceof EngineError ? this.lang.tr('engine.unreachable') : String(e)); }
    finally { this.busy.set(false); }
  }
  private async persist() { await this.store.patchPlantForm(this.plantId, { ...this.form() }); }
}

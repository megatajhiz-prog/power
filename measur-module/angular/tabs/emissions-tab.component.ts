import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LangService } from '../lang.service';
import { PlantStoreService } from '../plant-store.service';
import { POWER_PLANT_ENGINE } from '../engine.token';
import { EngineError } from '../../core/engine';
import { DatasetRecord } from '../../core/persistence-model';
import { AnalysisResponse, Schema, SeriesPayload, UnitType } from '../../core/types';
import { EMISSION_UNITS, EmissionsForm, buildEmissionsRequest } from '../../core/request-builder';
import { restrictToCatalogue } from '../../core/dataset';
import { EMISSION_FUELS, EMISSION_LIMIT_UNITS, EMISSION_SPECIES, EMISSION_STATIC_CONSTANTS, GWP_SPECIES, emissionView } from '../../core/env';

const EMPTY: EmissionsForm = { unit: 'GT', refO2: '15', fuel: 'natural_gas', annualHours: '8000', h2oFrac: '', wet: false, limits: [], gwp: [], statics: {}, steady: 'auto' };

@Component({
  selector: 'app-emissions-tab', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div [attr.dir]="lang.dir()">
  @if (!supported()) { <p class="text-warning">{{ lang.tr('em.unitOnly') }}</p> } @else {
    <label>{{ lang.tr('common.dataset') }}
      <select [value]="datasetId() ?? ''" (change)="pickDataset($any($event.target).value)"><option value=""></option>
        @for (d of datasets(); track d.id) { <option [value]="d.id">{{ d.name }} ({{ d.series.rows.length }})</option> }</select></label>
    @if (!datasets().length) { <p class="text-muted">{{ lang.tr('analysis.noDataset') }}</p> }
    <div class="d-flex gap-2 flex-wrap">
      <label>{{ lang.tr('em.refO2') }} <input style="direction:ltr" [value]="form().refO2 ?? ''" (input)="patch({ refO2: $any($event.target).value })"></label>
      <label>{{ lang.tr('em.fuel') }} <select [value]="form().fuel ?? ''" (change)="patch({ fuel: $any($event.target).value })">
        @for (f of fuels; track f) { <option>{{ f }}</option> }</select></label>
      <label>{{ lang.tr('em.annualHours') }} <input style="direction:ltr" [value]="form().annualHours ?? ''" (input)="patch({ annualHours: $any($event.target).value })"></label>
      <label><input type="checkbox" [checked]="!!form().wet" (change)="patch({ wet: $any($event.target).checked })"> {{ lang.tr('em.wet') }}</label>
      @if (form().wet) { <label>{{ lang.tr('em.h2o') }} <input style="direction:ltr" [value]="form().h2oFrac ?? ''" (input)="patch({ h2oFrac: $any($event.target).value })"></label> }
    </div>
    <h5>{{ lang.tr('em.constants') }}</h5>
    <div class="d-flex gap-2 flex-wrap">
      @for (c of constants; track c) { <label>{{ c }} <input style="direction:ltr" [value]="form().statics[c] ?? ''" [disabled]="hasColumn(c)" (input)="setStatic(c, $any($event.target).value)"></label> }
    </div>

    <h5>{{ lang.tr('em.limits') }}</h5>
    <p class="text-muted">{{ lang.tr('em.noLimitsNote') }}</p>
    @for (l of form().limits; track $index; let i = $index) {
      <div class="d-flex gap-2 flex-wrap align-items-end">
        <label>{{ lang.tr('em.species') }} <select [value]="l.species" (change)="setLimit(i, { species: $any($event.target).value })">@for (s of species; track s) { <option>{{ s }}</option> }</select></label>
        <label>{{ lang.tr('em.value') }} <input style="direction:ltr;width:7em" [value]="l.value" (input)="setLimit(i, { value: $any($event.target).value })"></label>
        <label>{{ lang.tr('em.unit') }} <select [value]="l.unit" (change)="setLimit(i, { unit: $any($event.target).value })">@for (u of limitUnits; track u) { <option>{{ u }}</option> }</select></label>
        <label>{{ lang.tr('em.limitRef') }} <input style="direction:ltr;width:5em" [value]="l.ref ?? ''" (input)="setLimit(i, { ref: $any($event.target).value })"></label>
        <label>{{ lang.tr('em.standard') }} <input [value]="l.std ?? ''" (input)="setLimit(i, { std: $any($event.target).value })"></label>
        <button class="btn btn-sm btn-outline-danger" (click)="removeLimit(i)">{{ lang.tr('common.remove') }}</button>
      </div> }
    <button class="btn btn-outline-secondary btn-sm" (click)="addLimit()">{{ lang.tr('common.add') }}</button>

    <h5>{{ lang.tr('em.gwp') }}</h5>
    @for (g of form().gwp; track $index; let i = $index) {
      <div class="d-flex gap-2 align-items-end">
        <select [value]="g.species" (change)="setGwp(i, { species: $any($event.target).value })">@for (s of gwpSpecies; track s) { <option>{{ s }}</option> }</select>
        <input style="direction:ltr;width:6em" [value]="g.value" (input)="setGwp(i, { value: $any($event.target).value })">
        <button class="btn btn-sm btn-outline-danger" (click)="removeGwp(i)">{{ lang.tr('common.remove') }}</button></div> }
    <button class="btn btn-outline-secondary btn-sm" (click)="addGwp()">{{ lang.tr('common.add') }}</button>

    <div class="my-2"><button class="btn btn-primary" [disabled]="busy() || !series()" (click)="run()">{{ busy() ? lang.tr('common.running') : lang.tr('common.run') }}</button></div>
    @if (error()) { <p class="text-danger" role="alert">{{ error() }}</p> }
    @if (view(); as v) {
      @if (v.noResult) { <p>{{ lang.tr('result.noResult') }}</p> } @else {
        <table style="direction:ltr"><tr><th>{{ lang.tr('res.species') }}</th><th>{{ lang.tr('res.conc') }}</th><th>{{ lang.tr('res.mass') }}</th><th>{{ lang.tr('res.specific') }}</th>
          <th>{{ lang.tr('res.annual') }}</th><th>{{ lang.tr('res.limit') }}</th><th>{{ lang.tr('res.ratio') }}</th><th>{{ lang.tr('res.status') }}</th></tr>
          @for (r of v.rows; track r.species) {
            <tr><td>{{ r.species }}</td><td>{{ fmt(r.concRefMgNm3) }}</td><td>{{ fmt(r.massKgH) }}</td><td>{{ fmt(r.specificGkWh) }}</td><td>{{ fmt(r.annualT) }}</td>
              <td>{{ r.limit === null ? '–' : r.limit + ' ' + r.limitUnit }}</td><td>{{ fmt(r.ratio) }}</td>
              <td [class]="'status-' + r.status">{{ lang.tr(statusKey(r.status)) }}</td></tr> }
        </table>
        <p style="direction:ltr">{{ lang.tr('res.co2int') }}: {{ fmt(v.co2Intensity) }} · {{ lang.tr('res.co2eq') }}: {{ fmt(v.co2eqIntensity) }}</p>
        @for (n of v.notes; track n) { <p class="text-muted">{{ n }}</p> }
        @if (v.diagnoses.length) { <h5>{{ lang.tr('res.diagnoses') }}</h5>
          @for (d of v.diagnoses; track d.code) { <div><b>{{ d.cause }}</b> — {{ d.evidence }}<ul>@for (a of d.actions; track a) { <li>{{ a }}</li> }</ul>
            @if (d.tradeoff) { <small>{{ lang.tr('res.tradeoff') }}: {{ d.tradeoff }}</small> }</div> } }
      }
    }
  }
  </div>`,
})
export class EmissionsTabComponent {
  readonly lang = inject(LangService);
  private engine = inject(POWER_PLANT_ENGINE);
  private store = inject(PlantStoreService);
  private plantId = inject(ActivatedRoute).parent!.snapshot.paramMap.get('plantId')!;

  readonly species = EMISSION_SPECIES; readonly limitUnits = EMISSION_LIMIT_UNITS; readonly fuels = EMISSION_FUELS;
  readonly gwpSpecies = GWP_SPECIES; readonly constants = EMISSION_STATIC_CONSTANTS;

  readonly schema = signal<Schema | null>(null);
  readonly form = signal<EmissionsForm>({ ...EMPTY });
  readonly datasetId = signal<string | undefined>(undefined);
  readonly datasets = signal<DatasetRecord[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly response = signal<AnalysisResponse | null>(null);

  readonly supported = computed(() => EMISSION_UNITS.includes(this.form().unit));
  readonly series = computed<SeriesPayload | null>(() => {
    const d = this.datasets().find(x => x.id === this.datasetId()); const sc = this.schema();
    return d && sc ? restrictToCatalogue(d.series, sc[this.form().unit].variables.map(v => v.name)) : null;
  });
  readonly view = computed(() => { const r = this.response(); return r && r.ok ? emissionView(r) : null; });

  constructor() {
    this.engine.schema().then(s => this.schema.set(s), () => this.error.set(this.lang.tr('engine.unreachable')));
    void this.load();
  }
  private async load() {
    const p = await this.store.getPlant(this.plantId);
    const f = (p?.form ?? {}) as { unit?: UnitType; datasetId?: string; em?: Partial<EmissionsForm> & { datasetId?: string } };
    this.form.set({ ...EMPTY, ...(f.em ?? {}), unit: f.unit ?? EMPTY.unit });
    this.datasetId.set(f.em?.datasetId ?? f.datasetId);
    this.datasets.set((await this.store.listDatasets(this.plantId)).filter(d => d.purpose !== 'effluent'));
  }
  private async persist() { await this.store.patchPlantForm(this.plantId, { em: { ...this.form(), datasetId: this.datasetId() } }); }

  hasColumn(c: string) { return !!this.series()?.columns.includes(c); }
  fmt(v: number | null) { return v === null ? '–' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toPrecision(3); }
  statusKey(s: string) { return ('status.' + s) as 'status.none'; }
  patch(p: Partial<EmissionsForm>) { this.form.update(f => ({ ...f, ...p })); void this.persist(); }
  pickDataset(id: string) { this.datasetId.set(id || undefined); void this.persist(); }
  setStatic(k: string, v: string) { this.patch({ statics: { ...this.form().statics, [k]: v } }); }
  addLimit() { this.patch({ limits: [...this.form().limits, { species: 'NOx', value: '', unit: 'mg/Nm3', ref: this.form().refO2 ?? '', std: '' }] }); }
  setLimit(i: number, p: Partial<EmissionsForm['limits'][number]>) { this.patch({ limits: this.form().limits.map((l, k) => (k === i ? { ...l, ...p } : l)) }); }
  removeLimit(i: number) { this.patch({ limits: this.form().limits.filter((_, k) => k !== i) }); }
  addGwp() { this.patch({ gwp: [...this.form().gwp, { species: 'CH4', value: '' }] }); }
  setGwp(i: number, p: Partial<EmissionsForm['gwp'][number]>) { this.patch({ gwp: this.form().gwp.map((g, k) => (k === i ? { ...g, ...p } : g)) }); }
  removeGwp(i: number) { this.patch({ gwp: this.form().gwp.filter((_, k) => k !== i) }); }

  async run() {
    const s = this.series(); if (!s) return;
    const b = buildEmissionsRequest(this.form(), s);
    if (!b.request) { this.error.set(b.errors.join('; ')); return; }
    this.busy.set(true); this.error.set(''); this.response.set(null);
    try { const r = await this.engine.analyze(b.request); if (!r.ok) this.error.set(r.error ?? ''); this.response.set(r); }
    catch (e) { this.error.set(e instanceof EngineError ? this.lang.tr('engine.unreachable') : String(e)); }
    finally { this.busy.set(false); }
  }
}

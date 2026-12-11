import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LangService } from '../lang.service';
import { PlantStoreService } from '../plant-store.service';
import { POWER_PLANT_ENGINE } from '../engine.token';
import { readTableFromFile } from '../file-table';
import { EngineError } from '../../core/engine';
import { DatasetRecord } from '../../core/persistence-model';
import { AnalysisResponse } from '../../core/types';
import { EffluentForm, EffluentLimitForm, StreamForm, buildEffluentRequest } from '../../core/request-builder';
import { ParsedTable, parseDelimited, toSeries } from '../../core/series';
import { cleanSeries, summarize } from '../../core/dataset';
import { DESTINATIONS, EFFLUENT_PARAMS, LIMIT_KINDS, STREAM_TYPES, checkEffluentColumns, effluentView, guessEffluentColumn } from '../../core/env';

const EMPTY: EffluentForm = { streams: [{ code: 'blowdown', type: 'cooling_tower_blowdown', dest: 'surface_water' }], limits: [] };

@Component({
  selector: 'app-effluent-tab', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div [attr.dir]="lang.dir()">
    <h5>{{ lang.tr('ef.streams') }}</h5>
    @for (s of form().streams; track $index; let i = $index) {
      <div class="d-flex gap-2 flex-wrap align-items-end">
        <label>{{ lang.tr('ef.code') }} <input style="direction:ltr;width:8em" [value]="s.code" (input)="setStream(i, { code: $any($event.target).value })"></label>
        <label>{{ lang.tr('ef.type') }} <select [value]="s.type" (change)="setStream(i, { type: $any($event.target).value })">@for (t of types; track t) { <option>{{ t }}</option> }</select></label>
        <label>{{ lang.tr('ef.dest') }} <select [value]="s.dest" (change)="setStream(i, { dest: $any($event.target).value })">@for (t of dests; track t) { <option>{{ t }}</option> }</select></label>
        <label>{{ lang.tr('ef.recvTemp') }} <input style="direction:ltr;width:6em" [value]="s.receivingTempC ?? ''" (input)="setStream(i, { receivingTempC: $any($event.target).value })"></label>
        <label>{{ lang.tr('ef.recoverable') }} <input style="direction:ltr;width:6em" [value]="s.recoverableFrac ?? ''" (input)="setStream(i, { recoverableFrac: $any($event.target).value })"></label>
        <button class="btn btn-sm btn-outline-danger" (click)="removeStream(i)">{{ lang.tr('common.remove') }}</button>
      </div> }
    <button class="btn btn-outline-secondary btn-sm" (click)="addStream()">{{ lang.tr('ef.addStream') }}</button>

    <h5>{{ lang.tr('ef.limits') }}</h5>
    @for (l of form().limits; track $index; let i = $index) {
      <div class="d-flex gap-2 flex-wrap align-items-end">
        <label>{{ lang.tr('ef.param') }} <select [value]="l.param" [disabled]="l.kind === 'delta_t'" (change)="setLimit(i, { param: $any($event.target).value })">
          @for (p of params; track p[0]) { <option [value]="p[0]">{{ p[1] }} ({{ p[2] }})</option> }</select></label>
        <label>{{ lang.tr('ef.kind') }} <select [value]="l.kind" (change)="setLimit(i, { kind: $any($event.target).value })">@for (k of kinds; track k) { <option>{{ k }}</option> }</select></label>
        <label>{{ lang.tr('ef.min') }} <input style="direction:ltr;width:6em" [value]="l.min ?? ''" (input)="setLimit(i, { min: $any($event.target).value })"></label>
        <label>{{ lang.tr('ef.max') }} <input style="direction:ltr;width:6em" [value]="l.max ?? ''" (input)="setLimit(i, { max: $any($event.target).value })"></label>
        <label>{{ lang.tr('ef.dest') }} <select [value]="l.dest ?? 'surface_water'" (change)="setLimit(i, { dest: $any($event.target).value })">@for (t of dests; track t) { <option>{{ t }}</option> }</select></label>
        <label>{{ lang.tr('ef.streams') }} <select [value]="l.stream ?? ''" (change)="setLimit(i, { stream: $any($event.target).value })">
          <option value="">{{ lang.tr('ef.allStreams') }}</option>@for (s of form().streams; track s.code) { <option>{{ s.code }}</option> }</select></label>
        <label>{{ lang.tr('em.standard') }} <input [value]="l.std ?? ''" (input)="setLimit(i, { std: $any($event.target).value })"></label>
        <button class="btn btn-sm btn-outline-danger" (click)="removeLimit(i)">{{ lang.tr('common.remove') }}</button>
      </div> }
    <button class="btn btn-outline-secondary btn-sm" (click)="addLimit()">{{ lang.tr('ef.addLimit') }}</button>
    <div class="d-flex gap-2 flex-wrap">
      <label>{{ lang.tr('ef.warnAt') }} <input style="direction:ltr;width:6em" placeholder="0.9" [value]="form().warnAt ?? ''" (input)="patch({ warnAt: $any($event.target).value })"></label>
      <label>{{ lang.tr('ef.energy') }} <input style="direction:ltr;width:8em" [value]="form().pElMwhPeriod ?? ''" (input)="patch({ pElMwhPeriod: $any($event.target).value })"></label>
    </div>

    <h5>{{ lang.tr('common.dataset') }}</h5>
    <p class="text-muted">{{ lang.tr('ef.columnsHelp') }}</p>
    <select [value]="datasetId() ?? ''" (change)="pickDataset($any($event.target).value)"><option value=""></option>
      @for (d of datasets(); track d.id) { <option [value]="d.id">{{ d.name }} ({{ d.series.rows.length }})</option> }</select>
    @if (datasetId()) { <button class="btn btn-sm btn-outline-danger" (click)="removeDataset()">{{ lang.tr('data.delete') }}</button> }
    <div class="mt-2">
      <input type="file" accept=".xlsx,.xls,.csv,.txt" (change)="onFile($any($event.target).files?.[0])" [attr.aria-label]="lang.tr('data.file')">
      <textarea rows="3" style="width:100%;direction:ltr" [attr.aria-label]="lang.tr('data.paste')" (input)="onText($any($event.target).value)"></textarea>
    </div>
    @if (table(); as tb) {
      <table><caption>{{ lang.tr('ef.mapping') }}</caption>
        @for (h of tb.header; track $index) { @if ($index !== 0) {
          <tr><td>{{ h }}</td><td><select [value]="mapping()[h] ?? ''" (change)="setMap(h, $any($event.target).value)">
            <option value="">{{ lang.tr('data.ignore') }}</option>@for (o of columnOptions(); track o) { <option>{{ o }}</option> }</select></td></tr> } }
      </table>
      @if (pending(); as pv) { <p style="direction:ltr">{{ pv.rows }} {{ lang.tr('data.rows') }} · {{ pv.start }} → {{ pv.end }} · {{ lang.tr('data.step') }}: {{ pv.stepSeconds ?? '–' }}</p> }
      @if (skipped()) { <p class="text-warning">{{ lang.tr('data.skipped', { n: skipped() }) }}</p> }
      <label>{{ lang.tr('data.name') }} <input [value]="name()" (input)="name.set($any($event.target).value)"></label>
      <button class="btn btn-primary" [disabled]="!pending() || !name().trim()" (click)="saveDataset()">{{ lang.tr('data.save') }}</button>
    }
    @if (check(); as c) {
      @if (c.streamsWithoutFlow.length) { <p class="text-danger">{{ lang.tr('ef.noFlow', { list: c.streamsWithoutFlow.join(', ') }) }}</p> }
      @if (c.unknown.length) { <p class="text-warning">{{ lang.tr('ef.unknownCols', { list: c.unknown.join(', ') }) }}</p> }
    }

    <div class="my-2"><button class="btn btn-primary" [disabled]="busy() || !series()" (click)="run()">{{ busy() ? lang.tr('common.running') : lang.tr('common.run') }}</button></div>
    @if (message()) { <p role="status">{{ message() }}</p> }
    @if (error()) { <p class="text-danger" role="alert">{{ error() }}</p> }
    @if (view(); as v) {
      @for (w of v.warnings; track w) { <p class="text-warning">{{ w }}</p> }
      @if (v.site; as s) {
        <h5>{{ lang.tr('ef.site') }}</h5>
        <table style="direction:ltr">
          <tr><td>{{ lang.tr('ef.volume') }}</td><td>{{ fmt(s.totalVolumeM3) }}</td></tr>
          <tr><td>{{ lang.tr('ef.specificVol') }}</td><td>{{ fmt(s.specificM3PerMwh) }}</td></tr>
          <tr><td>{{ lang.tr('ef.worst') }}</td><td>{{ fmt(s.ciMax) }}</td></tr>
          <tr><td>{{ lang.tr('ef.exceededN') }}</td><td>{{ s.exceeded }}</td></tr>
          <tr><td>{{ lang.tr('ef.warningN') }}</td><td>{{ s.warning }}</td></tr>
          <tr><td>{{ lang.tr('ef.reuse') }}</td><td>{{ fmt(s.reusePotentialM3) }}</td></tr>
        </table> }
      @for (st of v.streams; track st.code) {
        <h5>{{ st.code }} <small>{{ st.type }}</small> <span [class]="'status-' + st.status">{{ st.status }}</span></h5>
        <p style="direction:ltr">{{ lang.tr('ef.hours') }}: {{ fmt(st.hours) }} · {{ lang.tr('ef.volume') }}: {{ fmt(st.volumeM3) }} · {{ lang.tr('ef.worst') }}: {{ fmt(st.worstRatio) }}</p>
        <table style="direction:ltr"><tr><th>{{ lang.tr('ef.param') }}</th><th>{{ lang.tr('ef.mean') }}</th><th>{{ lang.tr('data.max') }}</th><th>{{ lang.tr('res.limit') }}</th>
          <th>{{ lang.tr('res.ratio') }}</th><th>{{ lang.tr('ef.exceedFrac') }}</th><th>{{ lang.tr('ef.load') }}</th><th>{{ lang.tr('res.status') }}</th></tr>
          @for (p of st.params; track p.param) {
            <tr><td>{{ p.param }} ({{ p.unit }})</td><td>{{ fmt(p.mean) }}</td><td>{{ fmt(p.max) }}</td><td>{{ fmt(p.limit) }}</td><td>{{ fmt(p.worstRatio) }}</td>
              <td>{{ p.exceedFraction === null ? '–' : (100 * p.exceedFraction).toFixed(0) + ' %' }}</td><td>{{ fmt(p.loadKgPeriod) }}</td>
              <td [class]="'status-' + p.status">{{ lang.tr(statusKey(p.status)) }}</td></tr> }
        </table>
        @for (d of st.diagnoses; track d.code) { <div><b>{{ d.cause }}</b> — {{ d.evidence }}<ul>@for (a of d.actions; track a) { <li>{{ a }}</li> }</ul></div> }
      }
    }
  </div>`,
})
export class EffluentTabComponent {
  readonly lang = inject(LangService);
  private engine = inject(POWER_PLANT_ENGINE);
  private store = inject(PlantStoreService);
  private plantId = inject(ActivatedRoute).parent!.snapshot.paramMap.get('plantId')!;

  readonly types = STREAM_TYPES; readonly dests = DESTINATIONS; readonly kinds = LIMIT_KINDS; readonly params = EFFLUENT_PARAMS;

  readonly form = signal<EffluentForm>({ ...EMPTY });
  readonly datasetId = signal<string | undefined>(undefined);
  readonly datasets = signal<DatasetRecord[]>([]);
  readonly table = signal<ParsedTable | null>(null);
  readonly mapping = signal<Record<string, string>>({});
  readonly name = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly response = signal<AnalysisResponse | null>(null);

  private codes = computed(() => this.form().streams.map(s => s.code.trim()).filter(Boolean));
  readonly columnOptions = computed(() => this.codes().flatMap(c => EFFLUENT_PARAMS.map(p => `${c}.${p[0]}`)));
  private conv = computed(() => { const t = this.table(); if (!t) return null; try { return toSeries(t, 0, this.mapping()); } catch { return null; } });
  readonly skipped = computed(() => this.conv()?.skippedRows ?? 0);
  private cleaned = computed(() => { const c = this.conv(); return c && c.series.rows.length && c.series.columns.length > 1 ? cleanSeries(c.series).series : null; });
  readonly pending = computed(() => { const c = this.cleaned(); return c ? summarize(c) : null; });
  readonly series = computed(() => this.datasets().find(d => d.id === this.datasetId())?.series ?? null);
  readonly check = computed(() => { const s = this.series(); return s ? checkEffluentColumns(s.columns, this.codes()) : null; });
  readonly view = computed(() => { const r = this.response(); return r && r.ok ? effluentView(r, Number(this.form().warnAt) || 0.9) : null; });

  constructor() { void this.load(); }
  private async load() {
    const p = await this.store.getPlant(this.plantId);
    const f = (p?.form ?? {}) as { ef?: Partial<EffluentForm> & { datasetId?: string } };
    this.form.set({ ...EMPTY, ...(f.ef ?? {}) });
    this.datasetId.set(f.ef?.datasetId);
    await this.reloadDatasets();
  }
  private async reloadDatasets() { this.datasets.set((await this.store.listDatasets(this.plantId)).filter(d => d.purpose === 'effluent')); }
  private async persist() { await this.store.patchPlantForm(this.plantId, { ef: { ...this.form(), datasetId: this.datasetId() } }); }

  fmt(v: number | null) { return v === null ? '–' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toPrecision(3); }
  statusKey(s: string) { return ('status.' + s) as 'status.none'; }
  patch(p: Partial<EffluentForm>) { this.form.update(f => ({ ...f, ...p })); void this.persist(); }
  setStream(i: number, p: Partial<StreamForm>) { this.patch({ streams: this.form().streams.map((s, k) => (k === i ? { ...s, ...p } : s)) }); this.remap(); }
  addStream() { this.patch({ streams: [...this.form().streams, { code: 'stream' + (this.form().streams.length + 1), type: 'other', dest: 'surface_water' }] }); }
  removeStream(i: number) { this.patch({ streams: this.form().streams.filter((_, k) => k !== i) }); }
  addLimit() { this.patch({ limits: [...this.form().limits, { param: 'ph', kind: 'range', dest: 'surface_water' }] }); }
  setLimit(i: number, p: Partial<EffluentLimitForm>) { this.patch({ limits: this.form().limits.map((l, k) => (k === i ? { ...l, ...p } : l)) }); }
  removeLimit(i: number) { this.patch({ limits: this.form().limits.filter((_, k) => k !== i) }); }
  pickDataset(id: string) { this.datasetId.set(id || undefined); this.response.set(null); void this.persist(); }
  async removeDataset() { const id = this.datasetId(); if (!id) return; await this.store.deleteDataset(id); this.datasetId.set(undefined); await this.reloadDatasets(); await this.persist(); }

  async onFile(f?: File) {
    if (!f) return;
    this.name.set(f.name.replace(/\.[^.]+$/, ''));
    try { this.setTable(await readTableFromFile(f)); this.error.set(''); }
    catch (e) { this.error.set(this.lang.tr('data.parseError', { msg: String((e as Error).message ?? e) })); }
  }
  onText(text: string) {
    try { this.setTable(parseDelimited(text)); this.error.set(''); }
    catch (e) { this.table.set(null); if (text.trim()) this.error.set(this.lang.tr('data.parseError', { msg: String((e as Error).message ?? e) })); }
  }
  private setTable(t: ParsedTable) { this.table.set(t); this.remap(); }
  private remap() {
    const t = this.table(); if (!t) return;
    const m: Record<string, string> = {};
    t.header.forEach((h, i) => { if (i !== 0) m[h] = guessEffluentColumn(h, this.codes()); });
    this.mapping.set(m);
  }
  setMap(h: string, v: string) { this.mapping.update(m => ({ ...m, [h]: v })); }

  async saveDataset() {
    const series = this.cleaned(); if (!series) return;
    const now = new Date().toISOString();
    const rec: DatasetRecord = { id: this.store.newId(), plantId: this.plantId, name: this.name().trim(), source: 'file', unit: 'GT', purpose: 'effluent', series, mapping: { ...this.mapping() }, createdAt: now, updatedAt: now };
    try {
      await this.store.saveDataset(rec); await this.reloadDatasets(); this.pickDataset(rec.id);
      this.table.set(null); this.message.set(this.lang.tr('data.saved'));
    } catch (e) { this.error.set(String((e as Error).message ?? e)); }
  }

  async run() {
    const s = this.series(); if (!s) return;
    const b = buildEffluentRequest(this.form(), s);
    if (!b.request) { this.error.set(b.errors.join('; ')); return; }
    this.busy.set(true); this.error.set(''); this.message.set(''); this.response.set(null);
    try { const r = await this.engine.analyze(b.request); if (!r.ok) this.error.set(r.error ?? ''); this.response.set(r); }
    catch (e) { this.error.set(e instanceof EngineError ? this.lang.tr('engine.unreachable') : String(e)); }
    finally { this.busy.set(false); }
  }
}

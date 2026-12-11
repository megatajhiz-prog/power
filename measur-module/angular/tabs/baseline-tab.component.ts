import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LangService } from '../lang.service';
import { PlantStoreService } from '../plant-store.service';
import { POWER_PLANT_ENGINE } from '../engine.token';
import { POWER_PLANT_LIVE_BRIDGE } from '../live-bridge.token';
import { DatasetRecord, DataSource } from '../../core/persistence-model';
import { Schema, SeriesPayload, UnitType } from '../../core/types';
import { guessVariable } from '../../core/request-builder';
import { ParsedTable, parseDelimited, toSeries } from '../../core/series';
import { CellError, LiveBuffer, OnlineConfig, OnlinePoint, cleanSeries, defaultOnlineConfig, filterRange, generateTimestamps,
  gridToTable, manualToSeries, summarize, validateOnlineConfig } from '../../core/dataset';

type Mode = 'file' | 'manual' | 'online';
const MANUAL_MAX_ROWS = 500;

/** Baseline tab: choose the unit, then add time-series datasets by file / manual entry / live connection. */
@Component({
  selector: 'app-baseline-tab', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div [attr.dir]="lang.dir()">
    <label>{{ lang.tr('unit.type') }}
      <select [value]="unit()" (change)="setUnit($any($event.target).value)">
        @for (u of unitKeys(); track u) { <option [value]="u">{{ schema()![u].label }} ({{ u }})</option> }</select></label>

    <h4>{{ lang.tr('data.datasets') }}</h4>
    @if (!datasets().length) { <p class="text-muted">{{ lang.tr('data.none') }}</p> }
    @for (d of datasets(); track d.id) {
      <div class="d-flex gap-2 align-items-center">
        <input type="radio" name="activeDs" [checked]="activeId() === d.id" (change)="setActive(d.id)" [attr.aria-label]="lang.tr('data.active')">
        <b>{{ d.name }}</b><small>{{ d.source }} · {{ d.series.rows.length }} {{ lang.tr('data.rows') }} · {{ d.series.rows[0]?.[0] }} → {{ d.series.rows[d.series.rows.length - 1]?.[0] }}</small>
        <button class="btn btn-sm btn-outline-danger" (click)="remove(d.id)">{{ lang.tr('data.delete') }}</button>
      </div>
    }

    <ul class="nav nav-pills my-2">
      @for (m of modes; track m[0]) { <li class="nav-item"><a class="nav-link" [class.active]="mode() === m[0]" href="javascript:void(0)" (click)="mode.set(m[0])">{{ lang.tr(m[1]) }}</a></li> }
    </ul>

    @if (mode() === 'file') {
      <input type="file" accept=".xlsx,.xls,.csv,.txt" (change)="onFile($any($event.target).files?.[0])" [attr.aria-label]="lang.tr('data.file')">
      <p>{{ lang.tr('data.paste') }}</p>
      <textarea rows="4" style="width:100%;direction:ltr" (input)="onText($any($event.target).value)"></textarea>
      @if (table(); as tb) {
        <label>{{ lang.tr('data.timeColumn') }}
          <select [value]="timeCol()" (change)="setTimeCol(+$any($event.target).value)">
            @for (h of tb.header; track $index) { <option [value]="$index">{{ h }}</option> }</select></label>
        <table><caption>{{ lang.tr('data.mapping') }}</caption>
          @for (h of tb.header; track $index) { @if ($index !== timeCol()) {
            <tr><td>{{ h }}</td><td><select [value]="mapping()[h] ?? ''" (change)="setMap(h, $any($event.target).value)">
              <option value="">{{ lang.tr('data.ignore') }}</option>
              @for (v of variables(); track v.name) { <option [value]="v.name">{{ v.name }} ({{ v.unit }})</option> }</select></td></tr> } }
        </table>
        <div class="d-flex gap-2">
          <label>{{ lang.tr('data.from') }} <input style="direction:ltr" placeholder="2024-01-01" [value]="from()" (input)="from.set($any($event.target).value)"></label>
          <label>{{ lang.tr('data.to') }} <input style="direction:ltr" placeholder="2024-12-31" [value]="to()" (input)="to.set($any($event.target).value)"></label>
        </div>
        <small class="text-muted">{{ lang.tr('data.rangeHint') }}</small>
        @if (fileInfo().skipped) { <p class="text-warning">{{ lang.tr('data.skipped', { n: fileInfo().skipped }) }}</p> }
      }
    }

    @if (mode() === 'manual') {
      <div class="d-flex gap-2 flex-wrap">
        <label>{{ lang.tr('manual.start') }} <input style="direction:ltr" [value]="mStart()" (input)="mStart.set($any($event.target).value)"></label>
        <label>{{ lang.tr('manual.step') }} <input type="number" min="1" [value]="mStep()" (input)="mStep.set(+$any($event.target).value)"></label>
        <label>{{ lang.tr('manual.count') }} <input type="number" min="1" [max]="manualMax" [value]="mCount()" (input)="mCount.set(+$any($event.target).value)"></label>
      </div>
      <fieldset><legend>{{ lang.tr('manual.columns') }}</legend>
        @for (v of variables(); track v.name) {
          <label class="me-2"><input type="checkbox" [checked]="mCols().includes(v.name)" (change)="toggleCol(v.name)"> {{ v.name }}</label> }
      </fieldset>
      <button class="btn btn-outline-primary" (click)="generate()">{{ lang.tr('manual.generate') }}</button>
      @if (cells().length) {
        <div style="max-height:320px;overflow:auto"><table style="direction:ltr">
          <tr><th>timestamp</th>@for (c of mCols(); track c) { <th>{{ c }}</th> }</tr>
          @for (r of cells(); track $index; let ri = $index) {
            <tr>@for (c of r; track $index; let ci = $index) {
              <td><input [value]="c" [class.is-invalid]="hasError(ri, ci)" (input)="setCell(ri, ci, $any($event.target).value)" size="14"></td> }</tr> }
        </table></div>
        @if (manual().errors.length) { <p class="text-danger" role="alert">{{ lang.tr('manual.error') }} ({{ manual().errors.length }})</p> }
      }
    }

    @if (mode() === 'online') {
      <div class="d-flex gap-2 flex-wrap">
        <label>{{ lang.tr('online.protocol') }} <select [value]="cfg().protocol" (change)="patchCfg({ protocol: $any($event.target).value })">
          <option value="opcua">OPC UA</option><option value="mqtt">MQTT</option></select></label>
        <label>{{ lang.tr('online.endpoint') }} <input style="direction:ltr" [value]="cfg().endpoint" (input)="patchCfg({ endpoint: $any($event.target).value })"
          [placeholder]="cfg().protocol === 'opcua' ? 'opc.tcp://host:4840' : 'broker:1883'"></label>
        <label>{{ lang.tr('online.interval') }} <input type="number" min="100" step="100" [value]="cfg().intervalMs" (input)="patchCfg({ intervalMs: +$any($event.target).value })"></label>
        <label>{{ lang.tr('online.maxRows') }} <input type="number" min="10" [value]="cfg().maxRows" (input)="patchCfg({ maxRows: +$any($event.target).value })"></label>
      </div>
      <small class="text-muted">{{ lang.tr('online.intervalHint') }}</small>
      <table><caption>{{ lang.tr('online.points') }}</caption>
        @for (p of cfg().points; track $index; let i = $index) {
          <tr><td><select [value]="p.column" (change)="setPoint(i, { column: $any($event.target).value })">
            @for (v of variables(); track v.name) { <option [value]="v.name">{{ v.name }}</option> }</select></td>
            <td><input style="direction:ltr" [value]="p.address" (input)="setPoint(i, { address: $any($event.target).value })" [attr.aria-label]="lang.tr('online.address')"></td>
            <td><button class="btn btn-sm btn-outline-danger" (click)="removePoint(i)">×</button></td></tr> }
      </table>
      <button class="btn btn-outline-secondary" (click)="addPoint()">{{ lang.tr('online.addPoint') }}</button>
      @if (!bridge) { <p class="text-warning">{{ lang.tr('online.noBridge') }}</p> }
      @for (e of cfgErrors(); track e) { <p class="text-danger small">{{ e }}</p> }
      <div class="d-flex gap-2 my-2">
        <button class="btn btn-primary" [disabled]="!bridge || running() || cfgErrors().length > 0" (click)="startLive()">{{ lang.tr('online.start') }}</button>
        <button class="btn btn-outline-secondary" [disabled]="!running()" (click)="stopLive()">{{ lang.tr('online.stop') }}</button>
        <button class="btn btn-outline-secondary" [disabled]="running() || !liveRows()" (click)="clearLive()">{{ lang.tr('online.clear') }}</button>
      </div>
      <p>{{ lang.tr('online.received') }}: {{ liveRows() }} · {{ lang.tr('online.dropped') }}: {{ liveDropped() }}</p>
    }

    @if (preview(); as pv) {
      <h4>{{ lang.tr('data.span') }}</h4>
      <p>{{ pv.rows }} {{ lang.tr('data.rows') }} · {{ pv.start }} → {{ pv.end }} · {{ lang.tr('data.step') }}: {{ pv.stepSeconds ?? '–' }}</p>
      @if (pv.irregular) { <p class="text-warning">{{ lang.tr('data.irregular') }}</p> }
      @if (cleanNote()) { <p class="text-muted">{{ cleanNote() }}</p> }
      <table style="direction:ltr"><tr><th></th><th>{{ lang.tr('data.missing') }}</th><th>{{ lang.tr('data.min') }}</th><th>{{ lang.tr('data.max') }}</th></tr>
        @for (c of pv.columns; track c.name) { <tr><td>{{ c.name }}</td><td>{{ c.missing }} ({{ c.missingPct.toFixed(1) }} %)</td><td>{{ c.min ?? '–' }}</td><td>{{ c.max ?? '–' }}</td></tr> }
      </table>
    }
    @if (candidate()) {
      <label>{{ lang.tr('data.name') }} <input [value]="name()" (input)="name.set($any($event.target).value)"></label>
      <button class="btn btn-primary" [disabled]="!name().trim() || busy()" (click)="save()">{{ mode() === 'online' ? lang.tr('online.saveBuffer') : lang.tr('data.save') }}</button>
    }
    @if (message()) { <p role="status">{{ message() }}</p> }
    @if (error()) { <p class="text-danger" role="alert">{{ error() }}</p> }
  </div>`,
})
export class BaselineTabComponent {
  readonly lang = inject(LangService);
  private store = inject(PlantStoreService);
  private engine = inject(POWER_PLANT_ENGINE);
  readonly bridge = inject(POWER_PLANT_LIVE_BRIDGE);
  private plantId = inject(ActivatedRoute).parent!.snapshot.paramMap.get('plantId')!;

  readonly modes: ReadonlyArray<readonly [Mode, 'data.excel' | 'data.manual' | 'data.online']> = [['file', 'data.excel'], ['manual', 'data.manual'], ['online', 'data.online']];
  readonly manualMax = MANUAL_MAX_ROWS;

  readonly schema = signal<Schema | null>(null);
  readonly unit = signal<UnitType>('GT');
  readonly datasets = signal<DatasetRecord[]>([]);
  readonly activeId = signal<string | undefined>(undefined);
  readonly mode = signal<Mode>('file');
  readonly name = signal('');
  readonly message = signal('');
  readonly error = signal('');
  readonly busy = signal(false);

  // file / paste
  readonly table = signal<ParsedTable | null>(null);
  readonly timeCol = signal(0);
  readonly mapping = signal<Record<string, string>>({});
  readonly from = signal('');
  readonly to = signal('');
  // manual
  readonly mStart = signal('2024-01-01 00:00:00');
  readonly mStep = signal(3600);
  readonly mCount = signal(24);
  readonly mCols = signal<string[]>([]);
  readonly cells = signal<string[][]>([]);
  // online
  readonly cfg = signal<OnlineConfig>(defaultOnlineConfig());
  readonly running = signal(false);
  readonly liveRows = signal(0);
  readonly liveDropped = signal(0);
  private live?: LiveBuffer;
  private stopFn?: () => Promise<void>;

  readonly unitKeys = computed(() => Object.keys(this.schema() ?? {}) as UnitType[]);
  readonly variables = computed(() => this.schema()?.[this.unit()].variables ?? []);
  readonly manual = computed(() => manualToSeries(['timestamp', ...this.mCols()], this.cells()));
  readonly cfgErrors = computed(() => validateOnlineConfig(this.cfg(), this.variables().map(v => v.name)));

  readonly fileInfo = computed(() => {
    const t = this.table(); if (!t) return { series: null as SeriesPayload | null, skipped: 0 };
    try { const r = toSeries(t, this.timeCol(), this.mapping()); return { series: r.series, skipped: r.skippedRows }; }
    catch { return { series: null, skipped: 0 }; }
  });
  private cleaned = computed(() => {
    let s: SeriesPayload | null = null;
    if (this.mode() === 'file') { const f = this.fileInfo().series; s = f ? filterRange(f, this.from(), this.to()) : null; }
    else if (this.mode() === 'manual') s = this.manual().errors.length ? null : this.manual().series;
    else { this.liveRows(); s = this.live && this.live.length ? this.live.toSeries() : null; }
    return s && s.rows.length && s.columns.length > 1 ? cleanSeries(s) : null;
  });
  readonly candidate = computed(() => this.cleaned()?.series ?? null);
  readonly preview = computed(() => { const c = this.candidate(); return c ? summarize(c) : null; });
  readonly cleanNote = computed(() => {
    const r = this.cleaned()?.report; if (!r) return '';
    return [r.sorted ? this.lang.tr('data.sorted') : '', r.duplicatesDropped ? this.lang.tr('data.duplicates', { n: r.duplicatesDropped }) : ''].filter(Boolean).join(' ');
  });

  constructor() {
    this.engine.schema().then(s => this.schema.set(s), () => this.error.set(this.lang.tr('engine.unreachable')));
    void this.reload();
  }

  private async reload() {
    const p = await this.store.getPlant(this.plantId);
    const f = (p?.form ?? {}) as { unit?: UnitType; datasetId?: string };
    if (f.unit) this.unit.set(f.unit);
    this.activeId.set(f.datasetId);
    this.datasets.set((await this.store.listDatasets(this.plantId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
  }

  async setUnit(u: UnitType) {
    this.unit.set(u); this.mCols.set([]); this.cells.set([]); this.remap();
    this.cfg.update(c => ({ ...c, points: [] }));
    await this.store.patchPlantForm(this.plantId, { unit: u, reference: {}, statics: {} });
  }
  async setActive(id: string) { this.activeId.set(id); await this.store.patchPlantForm(this.plantId, { datasetId: id }); }
  async remove(id: string) {
    await this.store.deleteDataset(id);
    if (this.activeId() === id) { this.activeId.set(undefined); await this.store.patchPlantForm(this.plantId, { datasetId: undefined }); }
    await this.reload();
  }

  // ---- file
  async onFile(f?: File) {
    if (!f) return;
    this.error.set(''); this.name.set(f.name.replace(/\.[^.]+$/, ''));
    try {
      if (/\.xlsx?$/i.test(f.name)) {
        const XLSX = await import('xlsx');
        // raw serial numbers (cellDates:false): the time zone of the browser must not shift timestamps
        const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: false });
        const grid = XLSX.utils.sheet_to_json<Array<string | number | null>>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
        this.setTable(gridToTable(grid, 0));
      } else this.onText(await f.text());
    } catch (e) { this.error.set(this.lang.tr('data.parseError', { msg: String((e as Error).message ?? e) })); }
  }
  onText(text: string) {
    try { this.setTable(parseDelimited(text)); this.error.set(''); }
    catch (e) { this.table.set(null); if (text.trim()) this.error.set(this.lang.tr('data.parseError', { msg: String((e as Error).message ?? e) })); }
  }
  private setTable(t: ParsedTable) { this.table.set(t); this.timeCol.set(0); this.remap(); }
  setTimeCol(i: number) { this.timeCol.set(i); this.remap(); }
  private remap() {
    const t = this.table(); if (!t) return;
    const prior = [...this.datasets()].reverse().find(d => d.mapping)?.mapping ?? {};
    const names = new Set(this.variables().map(v => v.name));
    const m: Record<string, string> = {};
    t.header.forEach((h, i) => { if (i !== this.timeCol()) m[h] = prior[h] && names.has(prior[h]) ? prior[h] : guessVariable(h, this.variables()); });
    this.mapping.set(m);
  }
  setMap(h: string, v: string) { this.mapping.update(m => ({ ...m, [h]: v })); }

  // ---- manual
  toggleCol(n: string) { this.mCols.update(c => (c.includes(n) ? c.filter(x => x !== n) : [...c, n])); this.cells.set([]); }
  generate() {
    const n = Math.min(Math.max(1, Math.floor(this.mCount())), MANUAL_MAX_ROWS);
    const ts = generateTimestamps(this.mStart(), this.mStep(), n);
    if (!ts.length) { this.error.set(this.lang.tr('manual.error')); return; }
    this.error.set('');
    this.cells.set(ts.map(t => [t, ...this.mCols().map(() => '')]));
  }
  setCell(r: number, c: number, v: string) { this.cells.update(g => g.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row))); }
  hasError(r: number, c: number): boolean { return this.manual().errors.some((e: CellError) => e.row === r && e.col === c); }

  // ---- online
  patchCfg(p: Partial<OnlineConfig>) { this.cfg.update(c => ({ ...c, ...p })); }
  addPoint() { const v = this.variables().find(x => !this.cfg().points.some(p => p.column === x.name)); if (v) this.cfg.update(c => ({ ...c, points: [...c.points, { column: v.name, address: '' }] })); }
  setPoint(i: number, p: Partial<OnlinePoint>) { this.cfg.update(c => ({ ...c, points: c.points.map((x, k) => (k === i ? { ...x, ...p } : x)) })); }
  removePoint(i: number) { this.cfg.update(c => ({ ...c, points: c.points.filter((_, k) => k !== i) })); }
  async startLive() {
    if (!this.bridge || this.running()) return;
    const c = this.cfg();
    this.live = new LiveBuffer(c.points.map(p => p.column), c.maxRows);
    this.liveRows.set(0); this.liveDropped.set(0); this.error.set('');
    try {
      this.stopFn = await this.bridge.start(c,
        s => { this.live?.push(s); this.liveRows.set(this.live?.length ?? 0); this.liveDropped.set(this.live?.dropped ?? 0); },
        msg => this.error.set(msg));
      this.running.set(true);
    } catch (e) { this.error.set(String((e as Error).message ?? e)); }
  }
  async stopLive() { try { await this.stopFn?.(); } finally { this.running.set(false); this.stopFn = undefined; } }
  clearLive() { this.live?.clear(); this.liveRows.set(0); this.liveDropped.set(0); }

  // ---- save
  async save() {
    const series = this.candidate(); if (!series) return;
    this.busy.set(true); this.error.set(''); this.message.set('');
    try {
      const now = new Date().toISOString();
      const source: DataSource = this.mode() === 'file' ? 'file' : this.mode();
      const rec: DatasetRecord = { id: this.store.newId(), plantId: this.plantId, name: this.name().trim(), source, unit: this.unit(), series,
        mapping: source === 'file' ? { ...this.mapping() } : undefined, createdAt: now, updatedAt: now };
      await this.store.saveDataset(rec);
      if (!this.activeId()) await this.setActive(rec.id);
      this.message.set(this.lang.tr('data.saved'));
      await this.reload();
    } catch (e) { this.error.set(String((e as Error).message ?? e)); }
    finally { this.busy.set(false); }
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LangService } from '../lang.service';
import { PlantStoreService } from '../plant-store.service';
import { POWER_PLANT_ENGINE } from '../engine.token';
import { EngineError } from '../../core/engine';
import { AnalysisResponse, Periods, Schema, UnitType } from '../../core/types';
import { EfficiencyForm, buildEfficiencyRequest, gate, guessVariable } from '../../core/request-builder';
import { ParsedTable, parseDelimited, toSeries } from '../../core/series';
import { PlantRecord } from '../../core/persistence-model';

const EMPTY: EfficiencyForm = { unit: 'GT', reference: {}, statics: {}, prices: {}, steady: 'auto', extra: {}, periods: '' };

@Component({
  selector: 'app-analysis-tab', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div [attr.dir]="lang.dir()">
  @if (schema(); as sc) {
    <label>{{ lang.tr('unit.type') }}
      <select [value]="form().unit" (change)="setUnit($any($event.target).value)">
        @for (u of unitKeys(); track u) { <option [value]="u">{{ sc[u].label }} ({{ u }})</option> }</select></label>

    <h4>{{ lang.tr('data.import') }}</h4>
    <textarea rows="4" style="width:100%;direction:ltr" (input)="setText($any($event.target).value)" placeholder="time,p_el_kw,t_amb_c,..."></textarea>
    @if (table(); as tb) {
      <table><tr><th>CSV</th><th>→</th></tr>
        @for (h of tb.header; track h; let i = $index) { @if (i !== 0) {
          <tr><td>{{ h }}</td><td><select [value]="mapping()[h] ?? ''" (change)="setMap(h, $any($event.target).value)">
            <option value=""></option>@for (v of sc[form().unit].variables; track v.name) { <option [value]="v.name">{{ v.name }}</option> }</select></td></tr> } }
      </table>
    }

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
  private plant = inject(ActivatedRoute).snapshot.data['plant'] as PlantRecord;

  readonly schema = signal<Schema | null>(null);
  readonly form = signal<EfficiencyForm>({ ...EMPTY, ...(this.plant.form as Partial<EfficiencyForm>) });
  readonly table = signal<ParsedTable | null>(null);
  readonly mapping = signal<Record<string, string>>({});
  readonly busy = signal(false);
  readonly error = signal('');
  readonly result = signal<AnalysisResponse | null>(null);

  readonly unitKeys = computed(() => Object.keys(this.schema() ?? {}) as UnitType[]);
  readonly series = computed(() => {
    const t = this.table(); if (!t) return null;
    try { return toSeries(t, 0, this.mapping()).series; } catch (e) { return null; }
  });
  readonly gateState = computed(() => {
    const sc = this.schema(), s = this.series();
    return sc && s ? gate(sc[this.form().unit], this.form(), s.columns.slice(1))
      : { missingColumns: [], missingConstants: [], missingReference: [], blocked: true };
  });
  readonly constantsShown = computed(() => []);

  constructor() {
    this.engine.schema().then(s => this.schema.set(s), e => this.error.set(e instanceof EngineError ? this.lang.tr('engine.unreachable') : String(e)));
  }
  missingText() { const g = this.gateState(); return [...g.missingColumns, ...g.missingConstants, ...g.missingReference].join(', '); }
  entries(o: Record<string, unknown> | undefined) { return Object.entries(o ?? {}); }
  refValue(n: string) { const v = this.form().reference[n]; return Array.isArray(v) ? v.join(',') : (v ?? ''); }

  patch(p: Partial<EfficiencyForm>) { this.form.update(f => ({ ...f, ...p })); void this.persist(); }
  setUnit(u: UnitType) {
    this.patch({ unit: u, reference: {}, statics: {} });
    const t = this.table(); if (t) this.remap(t);
  }
  setRef(name: string, kind: string, value: string) {
    this.patch({ reference: { ...this.form().reference, [name]: kind === 'range' ? value.split(',').map(x => x.trim()) : value } });
  }
  setStatic(name: string, value: string) { this.patch({ statics: { ...this.form().statics, [name]: value } }); }
  setText(text: string) {
    try { const t = parseDelimited(text); this.table.set(t); this.remap(t); this.error.set(''); } catch (e) { this.table.set(null); }
  }
  private remap(t: ParsedTable) {
    const sc = this.schema(); if (!sc) return;
    const m: Record<string, string> = {};
    t.header.forEach((h, i) => { if (i !== 0) m[h] = guessVariable(h, sc[this.form().unit].variables); });
    this.mapping.set(m);
  }
  setMap(h: string, v: string) { this.mapping.update(m => ({ ...m, [h]: v })); }

  async run() {
    const sc = this.schema(), s = this.series(); if (!sc || !s) return;
    const b = buildEfficiencyRequest(sc, this.form(), s);
    if (!b.request) { this.error.set(b.errors.join('; ')); return; }
    this.busy.set(true); this.error.set('');
    try { this.result.set(await this.engine.analyze(b.request)); }
    catch (e) { this.error.set(e instanceof EngineError ? this.lang.tr('engine.unreachable') : String(e)); }
    finally { this.busy.set(false); }
  }
  private async persist() { await this.store.savePlant({ ...this.plant, form: this.form() }); }
}

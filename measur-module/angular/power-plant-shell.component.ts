import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { LangService } from './lang.service';
import { PowerPlantTabService } from './power-plant-tab.service';
import { POWER_PLANT_MAIN_VIEWS, PowerPlantMainView } from './power-plant-routes';
import { PlantRecord } from '../core/persistence-model';

@Component({
  selector: 'app-power-plant-shell', standalone: true, imports: [RouterOutlet], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div [attr.dir]="lang.dir()" class="container-fluid">
    <h3>{{ plant.name }}</h3>
    <ul class="nav nav-tabs">
      @for (v of views; track v) {
        <li class="nav-item"><a class="nav-link" [class.active]="tabs.mainTab() === v" href="javascript:void(0)" (click)="tabs.goToMainTab(v)">{{ label(v) }}</a></li>
      }
    </ul>
    <router-outlet />
  </div>`,
})
export class PowerPlantShellComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  readonly lang = inject(LangService);
  readonly tabs = inject(PowerPlantTabService);
  readonly views = POWER_PLANT_MAIN_VIEWS;
  plant = this.route.snapshot.data['plant'] as PlantRecord;

  label(v: PowerPlantMainView) { return this.lang.tr(('tab.' + v) as `tab.${PowerPlantMainView}`); }

  ngOnInit() {
    this.tabs.plantId = this.plant.id;
    this.sync();
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.sync());
    this.destroyRef.onDestroy(() => { this.tabs.plantId = undefined; });
  }
  /** Only the route sets the tab, as in MEASUR's modules. */
  private sync() {
    let r = this.route.snapshot; let view: PowerPlantMainView | undefined;
    while (r) { view = (r.data['mainView'] as PowerPlantMainView) ?? view; r = r.firstChild as typeof r; if (!r) break; }
    if (view) this.tabs.mainTab.set(view);
  }
}

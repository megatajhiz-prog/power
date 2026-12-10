import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { POWER_PLANT_BASE, POWER_PLANT_MAIN_VIEWS, POWER_PLANT_SETUP_GATED_VIEWS, PowerPlantMainView } from './power-plant-routes';

@Injectable({ providedIn: 'root' })
export class PowerPlantTabService {
  private router = inject(Router);
  readonly mainTab = signal<PowerPlantMainView>('baseline');
  plantId: string | undefined;

  isAllowed(view: PowerPlantMainView, setupDone: boolean): boolean {
    return setupDone || !POWER_PLANT_SETUP_GATED_VIEWS.includes(view);
  }
  goToMainTab(view: PowerPlantMainView): void {
    if (this.plantId) this.router.navigate([POWER_PLANT_BASE, this.plantId, view]);
  }
  step(offset: 1 | -1): void {
    const i = POWER_PLANT_MAIN_VIEWS.indexOf(this.mainTab()) + offset;
    const next = POWER_PLANT_MAIN_VIEWS[i];
    if (next) this.goToMainTab(next);
  }
}

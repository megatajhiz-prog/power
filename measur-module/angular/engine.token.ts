import { InjectionToken } from '@angular/core';
import { HttpEngine, PowerPlantEngine } from '../core/engine';

/** Phase 1 uses the local Python service. Phase 2 provides a PyodideEngine under the same token; no component changes. */
export const POWER_PLANT_ENGINE = new InjectionToken<PowerPlantEngine>('POWER_PLANT_ENGINE', {
  providedIn: 'root',
  factory: () => new HttpEngine('http://127.0.0.1:8080'),
});

import { ResolveFn, RedirectCommand, Router, Routes } from '@angular/router';
import { inject } from '@angular/core';
import { PlantStoreService } from './plant-store.service';
import { POWER_PLANT_MAIN_VIEWS } from './power-plant-routes';
import { PlantRecord } from '../core/persistence-model';

/** Loads the plant before any tab renders; unknown id -> back to the list (no throw). */
export const plantResolver: ResolveFn<PlantRecord> = async route => {
  const router = inject(Router);
  const plant = await inject(PlantStoreService).getPlant(route.paramMap.get('plantId') ?? '');
  return plant ?? new RedirectCommand(router.parseUrl('/power-plant'));
};

/** Mount with: { path: 'power-plant', loadChildren: () => import('<this folder>/power-plant.routes').then(m => m.POWER_PLANT_ROUTES) } */
export const POWER_PLANT_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./plant-list.component').then(m => m.PlantListComponent) },
  {
    path: ':plantId',
    resolve: { plant: plantResolver },
    loadComponent: () => import('./power-plant-shell.component').then(m => m.PowerPlantShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: POWER_PLANT_MAIN_VIEWS[0] },
      ...POWER_PLANT_MAIN_VIEWS.map(view => ({ path: view, data: { mainView: view },
        loadComponent: view === 'analysis'
          ? () => import('./tabs/analysis-tab.component').then(m => m.AnalysisTabComponent)
          : view === 'baseline'
            ? () => import('./tabs/baseline-tab.component').then(m => m.BaselineTabComponent)
            : view === 'emissions'
              ? () => import('./tabs/emissions-tab.component').then(m => m.EmissionsTabComponent)
              : view === 'effluent'
                ? () => import('./tabs/effluent-tab.component').then(m => m.EffluentTabComponent)
                : () => import('./tabs/placeholder-tab.component').then(m => m.PlaceholderTabComponent) })),
    ],
  },
];

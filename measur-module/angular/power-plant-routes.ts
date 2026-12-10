/** Component-free (keeps the routing file and the tab service from importing each other). */
export const POWER_PLANT_MAIN_VIEWS = ['baseline', 'analysis', 'emissions', 'effluent', 'pfd', 'report'] as const;
export type PowerPlantMainView = typeof POWER_PLANT_MAIN_VIEWS[number];
/** Tabs blocked until the baseline has data and reference values (rule enforced by PowerPlantTabService). */
export const POWER_PLANT_SETUP_GATED_VIEWS: ReadonlyArray<PowerPlantMainView> = ['analysis', 'emissions', 'effluent', 'report'];
export const POWER_PLANT_BASE = '/power-plant';

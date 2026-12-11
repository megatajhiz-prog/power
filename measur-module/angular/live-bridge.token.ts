import { InjectionToken } from '@angular/core';
import { LiveBridge } from '../core/dataset';

/** Provided only by the desktop (Electron) build; null in the browser, where OPC UA / MQTT sockets are not possible. */
export const POWER_PLANT_LIVE_BRIDGE = new InjectionToken<LiveBridge | null>('POWER_PLANT_LIVE_BRIDGE', { providedIn: 'root', factory: () => null });

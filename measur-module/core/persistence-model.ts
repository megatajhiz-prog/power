import { AnalysisKind, UnitType } from './types';

/**
 * Data model for the module's own IndexedDB stores (powerPlants, powerPlantPfds, powerPlantPfdVersions) and the recoverable export bundle.
 * Large time series are NOT part of these records; they live in a separate chunked store and are exported separately.
 */
export const BUNDLE_FORMAT = 'ppee.bundle';
export const BUNDLE_SCHEMA_VERSION = 1;

export interface PlantRecord {
  id: string; name: string; kind: AnalysisKind; unit?: UnitType;
  /** The form state exactly as the user left it (strings), so reopening restores the screen. */
  form: unknown;
  updatedAt: string;
}
export interface PfdRecord { id: string; plantId: string; name: string; diagram: unknown; updatedAt: string; }
export interface PfdVersion { id: string; pfdId: string; label: string; diagram: unknown; savedAt: string; }

export interface Bundle {
  format: typeof BUNDLE_FORMAT;
  schema_version: number;
  exported_at: string;
  plants: PlantRecord[];
  pfds: PfdRecord[];
  versions: PfdVersion[];
}

export function makeBundle(plants: PlantRecord[], pfds: PfdRecord[], versions: PfdVersion[], now: Date = new Date()): Bundle {
  return { format: BUNDLE_FORMAT, schema_version: BUNDLE_SCHEMA_VERSION, exported_at: now.toISOString(), plants, pfds, versions };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;

export function validateBundle(raw: unknown): { ok: true; bundle: Bundle } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ['not an object'] };
  if (raw['format'] !== BUNDLE_FORMAT) errors.push(`format must be '${BUNDLE_FORMAT}'`);
  const v = raw['schema_version'];
  if (typeof v !== 'number' || !Number.isInteger(v)) errors.push('schema_version missing');
  else if (v > BUNDLE_SCHEMA_VERSION) errors.push(`bundle schema_version ${v} is newer than this app understands (${BUNDLE_SCHEMA_VERSION})`);
  const arr = (k: string): unknown[] => { const x = raw[k]; if (!Array.isArray(x)) { errors.push(`${k} must be a list`); return []; } return x; };
  const plants = arr('plants'), pfds = arr('pfds'), versions = arr('versions');
  const ids = new Set<string>();
  plants.forEach((p, i) => { if (!isObj(p) || !isStr(p['id']) || !isStr(p['name'])) errors.push(`plants[${i}] needs id and name`); else if (ids.has(p['id'] as string)) errors.push(`duplicate plant id ${p['id']}`); else ids.add(p['id'] as string); });
  const pfdIds = new Set<string>();
  pfds.forEach((p, i) => {
    if (!isObj(p) || !isStr(p['id']) || !isStr(p['plantId'])) { errors.push(`pfds[${i}] needs id and plantId`); return; }
    if (!ids.has(p['plantId'] as string)) errors.push(`pfds[${i}] refers to unknown plant ${p['plantId']}`);
    pfdIds.add(p['id'] as string);
  });
  versions.forEach((p, i) => { if (!isObj(p) || !isStr(p['id']) || !isStr(p['pfdId'])) errors.push(`versions[${i}] needs id and pfdId`); else if (!pfdIds.has(p['pfdId'] as string)) errors.push(`versions[${i}] refers to unknown pfd ${p['pfdId']}`); });
  return errors.length ? { ok: false, errors } : { ok: true, bundle: raw as unknown as Bundle };
}

export type ImportPolicy = 'replace' | 'keep-both';
export interface ImportPlan { plants: PlantRecord[]; pfds: PfdRecord[]; versions: PfdVersion[]; replacedPlantIds: string[]; renamed: Array<{ from: string; to: string }>; }

/** Decide what to write. 'replace' overwrites records with the same id; 'keep-both' gives clashing records fresh ids and a " (imported)" name. Never deletes anything. */
export function planImport(existingPlantIds: Set<string>, bundle: Bundle, policy: ImportPolicy, newId: () => string): ImportPlan {
  const map = new Map<string, string>();
  const replaced: string[] = [], renamed: ImportPlan['renamed'] = [];
  const plants = bundle.plants.map(p => {
    if (!existingPlantIds.has(p.id)) return p;
    if (policy === 'replace') { replaced.push(p.id); return p; }
    const id = newId(); map.set(p.id, id); renamed.push({ from: p.id, to: id });
    return { ...p, id, name: p.name + ' (imported)' };
  });
  const pfdMap = new Map<string, string>();
  const pfds = bundle.pfds.map(d => {
    const plantId = map.get(d.plantId) ?? d.plantId;
    if (plantId === d.plantId && policy === 'replace') return d;
    const id = newId(); pfdMap.set(d.id, id); return { ...d, id, plantId };
  });
  const versions = bundle.versions.map(v => {
    const pfdId = pfdMap.get(v.pfdId) ?? v.pfdId;
    return pfdId === v.pfdId ? v : { ...v, id: newId(), pfdId };
  });
  return { plants, pfds, versions, replacedPlantIds: replaced, renamed };
}

/** Keep the newest `max` versions of one diagram (ring buffer). Returns the ids to delete. */
export function versionsToDrop(versions: PfdVersion[], pfdId: string, max: number): string[] {
  const mine = versions.filter(v => v.pfdId === pfdId).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return mine.slice(Math.max(0, max)).map(v => v.id);
}

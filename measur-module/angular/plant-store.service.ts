import { Injectable } from '@angular/core';
import { makeBundle, validateBundle, planImport, versionsToDrop, Bundle, DatasetRecord, ImportPolicy, PfdRecord, PfdVersion, PlantRecord } from '../core/persistence-model';

const DB_NAME = 'power-plant';
const DB_VERSION = 2; // 2: + powerPlantDatasets
const STORES = ['powerPlants', 'powerPlantPfds', 'powerPlantPfdVersions', 'powerPlantDatasets'] as const;
export const MAX_PFD_VERSIONS = 30;

/**
 * Own IndexedDB database (separate from MEASUR's, so MEASUR's schema version and reset paths are untouched).
 * Recovery = per-save snapshot ring for PFDs + export/import bundle (core/persistence-model.ts).
 */
@Injectable({ providedIn: 'root' })
export class PlantStoreService {
  private dbPromise?: Promise<IDBDatabase>;

  private db(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  private async tx<T>(store: typeof STORES[number], mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db();
    return new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  newId(): string { return crypto.randomUUID(); }
  listPlants(): Promise<PlantRecord[]> { return this.tx('powerPlants', 'readonly', s => s.getAll()); }
  getPlant(id: string): Promise<PlantRecord | undefined> { return this.tx('powerPlants', 'readonly', s => s.get(id)); }
  async savePlant(p: PlantRecord): Promise<void> { await this.tx('powerPlants', 'readwrite', s => s.put({ ...p, updatedAt: new Date().toISOString() })); }
  /** Merge into the stored form (tabs share one record, so never write a stale whole copy). */
  async patchPlantForm(id: string, patch: Record<string, unknown>): Promise<PlantRecord | undefined> {
    const p = await this.getPlant(id);
    if (!p) return undefined;
    const next = { ...p, form: { ...(p.form as Record<string, unknown>), ...patch } };
    await this.savePlant(next);
    return next;
  }
  async deletePlant(id: string): Promise<void> {
    for (const d of (await this.listPfds()).filter(x => x.plantId === id)) await this.deletePfd(d.id);
    for (const d of await this.listDatasets(id)) await this.deleteDataset(d.id);
    await this.tx('powerPlants', 'readwrite', s => s.delete(id));
  }
  async listDatasets(plantId?: string): Promise<DatasetRecord[]> {
    const all = await this.tx('powerPlantDatasets', 'readonly', s => s.getAll());
    return plantId ? all.filter(d => d.plantId === plantId) : all;
  }
  getDataset(id: string): Promise<DatasetRecord | undefined> { return this.tx('powerPlantDatasets', 'readonly', s => s.get(id)); }
  async saveDataset(d: DatasetRecord): Promise<void> { await this.tx('powerPlantDatasets', 'readwrite', s => s.put({ ...d, updatedAt: new Date().toISOString() })); }
  async deleteDataset(id: string): Promise<void> { await this.tx('powerPlantDatasets', 'readwrite', s => s.delete(id)); }
  listPfds(): Promise<PfdRecord[]> { return this.tx('powerPlantPfds', 'readonly', s => s.getAll()); }
  listVersions(): Promise<PfdVersion[]> { return this.tx('powerPlantPfdVersions', 'readonly', s => s.getAll()); }

  /** Save the diagram and keep a snapshot; trims to MAX_PFD_VERSIONS. */
  async savePfd(d: PfdRecord, label: string): Promise<void> {
    const now = new Date().toISOString();
    await this.tx('powerPlantPfds', 'readwrite', s => s.put({ ...d, updatedAt: now }));
    await this.tx('powerPlantPfdVersions', 'readwrite', s => s.put({ id: this.newId(), pfdId: d.id, label, diagram: d.diagram, savedAt: now } satisfies PfdVersion));
    for (const id of versionsToDrop(await this.listVersions(), d.id, MAX_PFD_VERSIONS)) await this.tx('powerPlantPfdVersions', 'readwrite', s => s.delete(id));
  }
  async deletePfd(id: string): Promise<void> {
    for (const v of (await this.listVersions()).filter(x => x.pfdId === id)) await this.tx('powerPlantPfdVersions', 'readwrite', s => s.delete(v.id));
    await this.tx('powerPlantPfds', 'readwrite', s => s.delete(id));
  }

  async exportBundle(): Promise<Bundle> { return makeBundle(await this.listPlants(), await this.listPfds(), await this.listVersions(), await this.listDatasets()); }

  /** Returns the problems when the file is not importable; writes nothing in that case. */
  async importBundle(raw: unknown, policy: ImportPolicy): Promise<{ ok: true; plants: number } | { ok: false; errors: string[] }> {
    const v = validateBundle(raw);
    if (!v.ok) return v;
    const plan = planImport(new Set((await this.listPlants()).map(p => p.id)), v.bundle, policy, () => this.newId());
    for (const p of plan.plants) await this.tx('powerPlants', 'readwrite', s => s.put(p));
    for (const d of plan.pfds) await this.tx('powerPlantPfds', 'readwrite', s => s.put(d));
    for (const x of plan.versions) await this.tx('powerPlantPfdVersions', 'readwrite', s => s.put(x));
    for (const x of plan.datasets) await this.tx('powerPlantDatasets', 'readwrite', s => s.put(x));
    return { ok: true, plants: plan.plants.length };
  }
}

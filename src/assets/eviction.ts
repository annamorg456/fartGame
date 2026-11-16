// Asset eviction (PERF11, SPEC §45.11). The GLB, texture and import caches only grew: every garment or hair style
// tried stayed on the GPU for the session (30–120 MB each). Caches now register their evictable entries here
// (garment and hair GLBs, textures, imported models). The viewport sweeps every few seconds while nothing renders or
// loads: an entry the live scene uses (its geometries, or texture sources) or the document names anywhere (keyed
// outfits later in the timeline included) is in use; one unused for IDLE_MS is disposed and dropped from its cache,
// and when the unused entries hold more than UNUSED_BUDGET the oldest go first (after MIN_IDLE_MS). An evicted asset
// reloads through the load tracker, so renders wait for it like any load. Never runs in a render session. No React.
import type { BufferGeometry, Material, Object3D, Texture } from 'three';
import { geometryBytes, textureBytes } from './gpuBytes.ts';

export interface InUse {
  geometries: ReadonlySet<BufferGeometry>;
  sources: ReadonlySet<object>;
}

export type EvictableKind = 'garment' | 'hair' | 'texture' | 'import';

export interface Evictable {
  key: string;
  kind: EvictableKind;
  /** Asset or file ids that name this entry in a document (mutable: caches add ids as they learn them). */
  ids: string[];
  inUse(use: InUse): boolean;
  /** Estimated GPU bytes. */
  bytes(): number;
  /** Disposes the GPU resources and drops the entry from its cache. */
  evict(): void;
}

/** Unused this long → evicted. */
export const IDLE_MS = 30_000;
/** Above this many unused bytes the oldest unused entries go first. */
export const UNUSED_BUDGET = 192 * 1024 * 1024;
/** Under the budget rule an entry still needs this much idle time (a quick swap back finds it cached). */
export const MIN_IDLE_MS = 5_000;

interface Slot {
  item: Evictable;
  lastUsed: number;
}

const slots = new Map<string, Slot>();
const clock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** HUD: what the caches hold and what the sweeps freed. */
export const evictionStats = { entries: 0, cachedBytes: 0, unusedBytes: 0, evicted: 0, evictedBytes: 0, sweeps: 0 };

export function registerEvictable(item: Evictable): void {
  slots.set(item.key, { item, lastUsed: clock() });
}

/** An entry was asked for again (a cache hit): it counts as used now. */
export function touchEvictable(key: string): void {
  const slot = slots.get(key);
  if (slot) slot.lastUsed = clock();
}

export function forgetEvictable(key: string): void {
  slots.delete(key);
}

export function evictableEntry(key: string): Evictable | undefined {
  return slots.get(key)?.item;
}

export interface SweepOptions {
  use: InUse;
  /** Every string of the document (ids of assets, imports and keyed outfits). */
  referenced: ReadonlySet<string>;
  now?: number;
  idleMs?: number;
  unusedBudget?: number;
  minIdleMs?: number;
}

/** One sweep; returns the evicted keys. */
export function sweepAssets(options: SweepOptions): string[] {
  const now = options.now ?? clock();
  const idleMs = options.idleMs ?? IDLE_MS;
  const budget = options.unusedBudget ?? UNUSED_BUDGET;
  const minIdle = options.minIdleMs ?? MIN_IDLE_MS;
  const unused: Array<{ slot: Slot; bytes: number }> = [];
  let cached = 0;
  for (const slot of slots.values()) {
    const bytes = slot.item.bytes();
    cached += bytes;
    if (slot.item.ids.some((id) => options.referenced.has(id)) || slot.item.inUse(options.use)) slot.lastUsed = now;
    else unused.push({ slot, bytes });
  }
  unused.sort((a, b) => a.slot.lastUsed - b.slot.lastUsed);
  let unusedBytes = unused.reduce((sum, u) => sum + u.bytes, 0);
  const evicted: string[] = [];
  for (const { slot, bytes } of unused) {
    const idle = now - slot.lastUsed;
    if (idle < idleMs && !(unusedBytes > budget && idle >= minIdle)) continue;
    try {
      slot.item.evict();
    } catch (error: unknown) {
      console.warn(`Eviction of ${slot.item.key} failed`, error);
    }
    slots.delete(slot.item.key);
    evicted.push(slot.item.key);
    unusedBytes -= bytes;
    cached -= bytes;
    evictionStats.evicted++;
    evictionStats.evictedBytes += bytes;
  }
  evictionStats.entries = slots.size;
  evictionStats.cachedBytes = cached;
  evictionStats.unusedBytes = unusedBytes;
  evictionStats.sweeps++;
  return evicted;
}

// --- shared helpers for the caches ---------------------------------------------------------------------------------

/** Geometries derived from a cached one (shared pair-mask splits): used and disposed with it. */
const derived = new WeakMap<BufferGeometry, BufferGeometry[]>();
/** Extra per-geometry data owned elsewhere (SMOOTH1 tables): disposed with the geometry. */
const disposers = new Set<(geometry: BufferGeometry) => void>();

export function linkDerivedGeometry(from: BufferGeometry, to: BufferGeometry): void {
  const list = derived.get(from) ?? [];
  if (!list.includes(to)) list.push(to);
  derived.set(from, list);
}

export function onGeometryEvicted(dispose: (geometry: BufferGeometry) => void): void {
  disposers.add(dispose);
}

/** The geometries, materials and textures of a cached scene graph (derived geometries included). */
export function resourcesOf(root: Object3D): { geometries: BufferGeometry[]; materials: Material[]; textures: Texture[] } {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  root.traverse((node) => {
    const mesh = node as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
    if (mesh.geometry?.isBufferGeometry) {
      geometries.add(mesh.geometry);
      for (const d of derived.get(mesh.geometry) ?? []) geometries.add(d);
    }
    for (const m of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) materials.add(m);
  });
  const textures = new Set<Texture>();
  for (const m of materials) collectTextures(m, textures);
  return { geometries: [...geometries], materials: [...materials], textures: [...textures] };
}

/** Textures of a material: its properties and its shader uniforms. */
export function collectTextures(material: Material, out: Set<Texture>): void {
  for (const value of Object.values(material)) {
    if (value && typeof value === 'object' && (value as Texture).isTexture) out.add(value as Texture);
  }
  const uniforms = (material as Material & { uniforms?: Record<string, { value: unknown } | undefined> }).uniforms;
  for (const u of Object.values(uniforms ?? {})) {
    const v = u?.value;
    if (v && typeof v === 'object' && (v as Texture).isTexture) out.add(v as Texture);
  }
}

/** GPU bytes of cached resources (gpuBytes.ts). */
export function resourceBytes(resources: { geometries: readonly BufferGeometry[]; textures: readonly Texture[] }): number {
  let bytes = 0;
  for (const g of resources.geometries) bytes += geometryBytes(g);
  const sources = new Set<object>();
  for (const t of resources.textures) {
    if (sources.has(t.source)) continue;
    sources.add(t.source);
    bytes += textureBytes(t);
  }
  return bytes;
}

export function usesAny(use: InUse, resources: { geometries: readonly BufferGeometry[]; textures: readonly Texture[] }): boolean {
  return resources.geometries.some((g) => use.geometries.has(g)) || resources.textures.some((t) => use.sources.has(t.source));
}

export function disposeGeometry(geometry: BufferGeometry): void {
  for (const fn of disposers) fn(geometry);
  geometry.dispose();
}

export function disposeResources(resources: { geometries: readonly BufferGeometry[]; materials: readonly Material[]; textures: readonly Texture[] }): void {
  for (const g of resources.geometries) disposeGeometry(g);
  for (const m of resources.materials) m.dispose();
  for (const t of resources.textures) t.dispose();
}

/**
 * What the live scene uses: its geometries and the sources of its textures (clones share a source). `compiled`
 * gives the uniforms a renderer compiled a material with (shader patches add their textures there).
 */
export function sceneUse(roots: readonly Object3D[], compiled?: (material: Material) => Record<string, { value: unknown } | undefined> | undefined): InUse {
  const geometries = new Set<BufferGeometry>();
  const sources = new Set<object>();
  const textures = new Set<Texture>();
  const materials = new Set<Material>();
  for (const root of roots) {
    root.traverse((node) => {
      const mesh = node as Object3D & { geometry?: BufferGeometry; material?: Material | Material[]; customDepthMaterial?: Material; customDistanceMaterial?: Material };
      if (mesh.geometry?.isBufferGeometry) geometries.add(mesh.geometry);
      for (const m of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) materials.add(m);
      if (mesh.customDepthMaterial) materials.add(mesh.customDepthMaterial);
      if (mesh.customDistanceMaterial) materials.add(mesh.customDistanceMaterial);
    });
    const scene = root as Object3D & { background?: unknown; environment?: unknown };
    for (const t of [scene.background, scene.environment]) if (t && typeof t === 'object' && (t as Texture).isTexture) textures.add(t as Texture);
  }
  for (const m of materials) {
    collectTextures(m, textures);
    for (const u of Object.values(compiled?.(m) ?? {})) {
      const v = u?.value;
      if (v && typeof v === 'object' && (v as Texture).isTexture) textures.add(v as Texture);
    }
  }
  for (const t of textures) sources.add(t.source);
  return { geometries, sources };
}

/** Every string in a plain JSON value (the document), map keys included: ids referenced anywhere. */
export function referencedStrings(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'string') out.add(value);
  else if (Array.isArray(value)) for (const v of value) referencedStrings(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      referencedStrings(v, out);
    }
  }
  return out;
}

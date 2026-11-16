// Shared subdivision data per body or garment geometry (SMOOTH1, SPEC §5.9): the worker builds the cage, the fitted
// rest positions and the stencil tables (level 1 first, then level 2); this module writes the fitted cage into the
// geometry (so level 0 and the deform pass use it), and turns each level into GPU tables (float data textures) and a
// drawable geometry (face-varying UVs, stubble/scalp weights and mask cells carried to the child faces). Everything
// here is shared by every character with that body or garment: per character there are only render targets and
// meshes (deformPass.ts). Clones of a geometry (garments re-bound to another bone order) share it through a key in
// userData, which three.js copies by reference.
import {
  BufferAttribute, BufferGeometry, DataTexture, FloatType, NearestFilter, RGBAFormat, RGFormat, Sphere, type Texture,
} from 'three';
import { onGeometryEvicted } from '../../assets/eviction.ts';
import { addGeometryBytes } from '../../assets/gpuBytes.ts';
import { trackLoad } from '../../assets/loadTracker.ts';
import { BODY_OPTIONS, type BaseResult, buildBase, buildLevel2, GARMENT_OPTIONS, type LevelData, type SubdivOptions } from './build.ts';
import type { SubdivRequest, SubdivResponse } from './subdivWorker.ts';
import { interpolate } from './visible.ts';

/** Texel rows of every subdivision texture are this wide. */
export const SUBDIV_TEX_WIDTH = 1024;

export type SubdivKind = 'body' | 'garment';

/** One level on the GPU (shared). */
export interface GpuLevel {
  count: number;
  rows: number;
  offsets: Texture;
  entries: Texture;
  parents: Texture;
  /** `count` dummy points for the stencil pass. */
  points: BufferGeometry;
  /** The drawable mesh of the level (positions come from the pass textures). */
  geometry: BufferGeometry;
  triangles: number;
  bytes: number;
}

/** Attributes that are not interpolated (the pass provides positions and normals; CLOTH2 crease tags only shape the
 * cage) or are categorical. */
const SKIP = new Set(['position', 'normal', 'skinIndex', 'skinWeight', 'tangent', '_crease']);
// SWIM1: `_zone` (fabric / ties / hardware) is categorical too.
const CATEGORICAL = /cell|marker|zone/i;

export const rowsFor = (count: number): number => Math.max(1, Math.ceil(count / SUBDIV_TEX_WIDTH));

export class SubdivSource {
  /** Resolves once the fitted cage is written and level 1 is available. */
  readonly ready: Promise<void>;
  /** Resolves when level 2 has arrived too (reported to the load tracker: renders wait for it). */
  readonly complete: Promise<void>;
  readonly inputCount: number;
  private readonly data: [null, LevelData | null, LevelData | null] = [null, null, null];
  private readonly gpu: [null, GpuLevel | null, GpuLevel | null] = [null, null, null];
  private base: BaseResult | null = null;
  private failed = false;
  private disposed = false;

  constructor(private readonly geometry: BufferGeometry, readonly kind: SubdivKind) {
    this.inputCount = geometry.getAttribute('position').count;
    const options = { ...(kind === 'body' ? BODY_OPTIONS : GARMENT_OPTIONS) };
    // A geometry that is already fitted (a clone made after fitting) keeps its cage.
    if (geometry.userData.ssCageFitted) options.fitIterations = 0;
    let done: () => void = () => undefined;
    this.complete = trackLoad(new Promise<void>((resolve) => (done = resolve)));
    this.ready = startBuild(geometry, options, (level) => {
      if (!this.disposed) this.data[2] = level;
      done();
    }).then(
      (base) => {
        if (this.disposed) return;
        this.base = base;
        this.data[1] = base.level1;
        this.applyFit(base);
      },
      (error: unknown) => {
        this.failed = true;
        done();
        console.warn('Subdivision tables could not be built', error);
      },
    );
  }

  /** Highest level whose tables have arrived (0 while loading or on failure). */
  get maxLevel(): 0 | 1 | 2 {
    if (this.failed || !this.data[1]) return 0;
    return this.data[2] ? 2 : 1;
  }

  /** PERF10: the tables could not be built (renders stop instead of drawing the cage). */
  get buildFailed(): boolean {
    return this.failed;
  }

  get stats(): BaseResult['stats'] | null {
    return this.base?.stats ?? null;
  }

  /** Triangles drawn at a level (level 0: the source geometry). */
  triangles(level: number): number {
    if (level <= 0) {
      const index = this.geometry.getIndex();
      return Math.round((index ? index.count : this.inputCount) / 3);
    }
    const data = this.data[Math.min(2, level) as 1 | 2];
    return data ? data.vis.faces * 2 : 0;
  }

  /** PERF11: GPU bytes of the built tables (the level geometries count where they are drawn). */
  get bytes(): number {
    let bytes = 0;
    for (const gpu of this.gpu) if (gpu) bytes += gpu.bytes;
    return bytes;
  }

  /** PERF11: frees the GPU tables and level geometries (the cached asset was evicted). */
  dispose(): void {
    this.disposed = true;
    for (const gpu of this.gpu) {
      if (!gpu) continue;
      gpu.offsets.dispose();
      gpu.entries.dispose();
      gpu.parents.dispose();
      gpu.points.dispose();
      gpu.geometry.dispose();
    }
    this.gpu[1] = null;
    this.gpu[2] = null;
    this.data[1] = null;
    this.data[2] = null;
  }

  /** GPU tables and drawable geometry of a level (built on first use). */
  level(level: 1 | 2): GpuLevel | null {
    const cached = this.gpu[level];
    if (cached) return cached;
    if (this.disposed) return null;
    const data = this.data[level];
    if (!data) return null;
    const gpu = this.toGpu(data);
    this.gpu[level] = gpu;
    console.info(`[subdiv] ${this.geometry.name || this.kind} level ${level}: ${data.table.count} vertices, ${gpu.triangles} triangles, ${(gpu.bytes / 1e6).toFixed(1)} MB`);
    return gpu;
  }

  private applyFit(base: BaseResult): void {
    if (this.geometry.userData.ssCageFitted) return;
    const position = this.geometry.getAttribute('position') as BufferAttribute;
    for (let v = 0; v < position.count; v++) {
      const c = base.weld[v]! * 3;
      position.setXYZ(v, base.fitted[c]!, base.fitted[c + 1]!, base.fitted[c + 2]!);
    }
    position.needsUpdate = true;
    this.geometry.userData.ssCageFitted = true;
    const [before, after] = base.fitError;
    console.info(`[subdiv] ${this.geometry.name || this.kind}: cage fitted, limit error ${(before * 1000).toFixed(1)} → ${(after * 1000).toFixed(1)} mm`);
  }

  private toGpu(data: LevelData): GpuLevel {
    const { table, vis } = data;
    const offsets = new Float32Array(rowsFor(table.count) * SUBDIV_TEX_WIDTH * 2);
    for (let i = 0; i < table.count; i++) {
      offsets[i * 2] = table.offsets[i]!;
      offsets[i * 2 + 1] = table.offsets[i + 1]! - table.offsets[i]!;
    }
    const entryCount = table.indices.length;
    const entries = new Float32Array(rowsFor(entryCount) * SUBDIV_TEX_WIDTH * 2);
    for (let e = 0; e < entryCount; e++) {
      entries[e * 2] = table.indices[e]!;
      entries[e * 2 + 1] = table.weights[e]!;
    }
    const parents = new Float32Array(rowsFor(table.count) * SUBDIV_TEX_WIDTH * 4);
    parents.set(Float32Array.from(table.parents));

    const points = new BufferGeometry();
    points.setAttribute('position', new BufferAttribute(new Float32Array(table.count), 1));
    points.boundingSphere = new Sphere(); // never computed from the 1-component dummy attribute
    const geometry = new BufferGeometry();
    geometry.name = `${this.geometry.name}:subdiv`;
    geometry.setIndex(new BufferAttribute(vis.index, 1));
    const rest = new Float32Array(vis.ref.length * 3);
    for (let v = 0; v < vis.ref.length; v++) for (let k = 0; k < 3; k++) rest[v * 3 + k] = data.rest[vis.ref[v]! * 3 + k]!;
    geometry.setAttribute('position', new BufferAttribute(rest, 3));
    geometry.setAttribute('ssRef', new BufferAttribute(Float32Array.from(vis.ref), 1));
    for (const [name, attribute] of Object.entries(this.geometry.attributes)) {
      if (SKIP.has(name)) continue;
      const source = attribute;
      const plain = source instanceof BufferAttribute && !source.normalized;
      const values = plain ? source.array : Float32Array.from({ length: source.count * source.itemSize }, (_, i) => source.getComponent(Math.floor(i / source.itemSize), i % source.itemSize));
      geometry.setAttribute(name, new BufferAttribute(interpolate(vis, values, source.itemSize, CATEGORICAL.test(name)), source.itemSize));
    }
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    const bytes = offsets.byteLength + entries.byteLength + parents.byteLength;
    return {
      count: table.count, rows: rowsFor(table.count),
      offsets: dataTexture(offsets, rowsFor(table.count), RGFormat),
      entries: dataTexture(entries, rowsFor(entryCount), RGFormat),
      parents: dataTexture(parents, rowsFor(table.count), RGBAFormat),
      points, geometry, triangles: vis.faces * 2, bytes,
    };
  }
}

function dataTexture(data: Float32Array, rows: number, format: typeof RGFormat | typeof RGBAFormat): DataTexture {
  const texture = new DataTexture(data, SUBDIV_TEX_WIDTH, rows, format, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

const sources = new Map<string, SubdivSource>();
let nextKey = 1;

const sourceOf = (geometry: BufferGeometry): SubdivSource | undefined => {
  const key = geometry.userData.ssSubdivKey as string | undefined;
  return key ? sources.get(key) : undefined;
};

// PERF11 (SPEC §45.11): an evicted geometry takes its tables along; the HUD and the caches count them with it.
onGeometryEvicted((geometry) => {
  const key = geometry.userData.ssSubdivKey as string | undefined;
  const source = key ? sources.get(key) : undefined;
  if (!key || !source) return;
  source.dispose();
  sources.delete(key);
  delete geometry.userData.ssSubdivKey;
});
addGeometryBytes((geometry) => sourceOf(geometry)?.bytes ?? 0);

/** The shared subdivision source of a body or garment geometry (starts building on first call). */
export function subdivSource(geometry: BufferGeometry, kind: SubdivKind): SubdivSource {
  let key = geometry.userData.ssSubdivKey as string | undefined;
  let source = key ? sources.get(key) : undefined;
  if (!source) {
    key = `subdiv-${nextKey++}`;
    geometry.userData.ssSubdivKey = key;
    source = new SubdivSource(geometry, kind);
    sources.set(key, source);
  }
  return source;
}

// --- worker client -------------------------------------------------------------------------------------------------

let worker: Worker | null | undefined;
let requestId = 1;
const pending = new Map<number, { base: (b: BaseResult) => void; level2: (l: LevelData) => void; fail: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === 'undefined' ? null : new Worker(new URL('./subdivWorker.ts', import.meta.url), { type: 'module', name: 'subdiv' });
    worker?.addEventListener('message', (event: MessageEvent<SubdivResponse>) => {
      const reply = event.data;
      const job = pending.get(reply.id);
      if (!job) return;
      if (reply.kind === 'base') job.base(reply.base);
      else if (reply.kind === 'level2') {
        job.level2(reply.level);
        pending.delete(reply.id);
      } else {
        job.fail(new Error(reply.message));
        pending.delete(reply.id);
      }
    });
  } catch {
    worker = null;
  }
  return worker;
}

function cageInput(geometry: BufferGeometry): SubdivRequest['input'] {
  const position = geometry.getAttribute('position');
  const positions = Float32Array.from({ length: position.count * 3 }, (_, i) => position.getComponent(Math.floor(i / 3), i % 3));
  const index = geometry.getIndex();
  const indices = index ? Uint32Array.from(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i);
  const cell = geometry.getAttribute('maskCell');
  const uv = geometry.getAttribute('uv');
  const crease = geometry.getAttribute('_crease');
  return {
    positions, index: indices,
    vertexKeys: cell ? Float32Array.from({ length: cell.count }, (_, i) => cell.getX(i)) : undefined,
    uvs: uv ? Float32Array.from({ length: uv.count * 2 }, (_, i) => uv.getComponent(Math.floor(i / 2), i % 2)) : undefined,
    crease: crease ? Float32Array.from({ length: crease.count }, (_, i) => crease.getX(i)) : undefined,
  };
}

function startBuild(geometry: BufferGeometry, options: SubdivOptions, level2: (l: LevelData) => void): Promise<BaseResult> {
  const input = cageInput(geometry);
  const w = getWorker();
  if (!w) {
    // No worker (tests, old browsers): build on this thread.
    const { base, state } = buildBase(input, options);
    level2(buildLevel2(state));
    return Promise.resolve(base);
  }
  return new Promise((resolve, reject) => {
    const id = requestId++;
    pending.set(id, { base: resolve, level2, fail: reject });
    const request: SubdivRequest = { id, input, options };
    w.postMessage(request);
  });
}

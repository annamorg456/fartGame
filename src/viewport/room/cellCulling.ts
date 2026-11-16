// Cell culling at render time (HOUSE3, SPEC §47.4). In a house, each render of the main scene asks which rooms its
// camera can see (src/rooms/visibility.ts: the frustum plus the portal test through the openings) and hides, for that
// render only, the shell meshes of the other rooms and every prop, character, blanket and particle cloud that touches
// none of the rooms in view. Shadow-map renders (inside the same render call) show them again, so what is culled
// still casts its shadow and lamps of culled rooms keep lighting (lights are never culled): what is culled cannot be
// seen, so the pixels are the same (renders use it too; `npm run parity`). The editor's profile field
// houseShadowCasters 'near' shows only the rooms one opening away from the rooms in view for the shadows (farther
// rooms neither draw nor cast; renders: 'all'). Every camera gets its own answer (the
// editor view, look-through, the crossfade's second view, captures). Simulation is untouched (time-based). Single
// rooms cost nothing (no model). React-free; CellCulling.tsx installs it.
import { Box3, type Camera, Frustum, Matrix4, type Object3D, type Scene, Sphere, Vector3, type WebGLRenderer } from 'three';
import type { Id } from '../../document/types.ts';
import { particleBoundsOf, particleMeshes } from '../../particles/systems.ts';
import { resolveProfile } from '../../quality/index.ts';
import { cellsTouching, type FrustumPlane, type HouseModel, visibleCells } from '../../rooms/visibility.ts';
import { characterParts, characterSphere } from '../culling/characterBounds.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

/** Entities that are culled with their rooms (lights and cameras never are). */
export type CulledKind = 'prop' | 'character' | 'blanket';

interface Target {
  object: Object3D;
  /** Rooms the object touches; empty = outside the house (never culled). */
  cells: readonly string[];
}

/** What the last main render culled, and its draw calls in the main pass and in its shadow maps (perf HUD, bench). */
export const cellCullingStats = { rooms: 0, drawn: 0, objects: 0, culled: 0, mainDraws: 0, shadowDraws: 0 };

const frustum = new Frustum();
const projection = new Matrix4();
const box = new Box3();
const sphere = new Sphere();
const point = new Vector3();
const planes: FrustumPlane[] = Array.from({ length: 6 }, () => ({ normal: [0, 0, 0] as [number, number, number], constant: 0 }));

/** A prop's footprint is kept while its root's world matrix and child count are unchanged (props rarely move). */
interface FootprintCache {
  matrix: Float64Array;
  children: number;
  cells: readonly string[];
}

class CellCulling {
  private model: HouseModel | null = null;
  private shell = new Map<string, Object3D[]>();
  private entities: () => ReadonlyArray<readonly [Id, CulledKind]> = () => [];
  private frame = 0;
  private targetsFrame = -1;
  private targets: Target[] = [];
  private readonly cache = new WeakMap<Object3D, FootprintCache>();
  /** Objects hidden by the render in progress (restored after it), and those of them that cast shadows. */
  private hidden: Object3D[] = [];
  private casting: Object3D[] = [];
  private depth = 0;
  private lastCamera: Camera | null = null;
  private readonly lastView = new Matrix4();
  private readonly lastProjection = new Matrix4();
  private lastVisible: readonly string[] = [];
  private lastModel: HouseModel | null = null;
  /** The rooms in view of the frame's first main render, and its listeners (sun fit, lamp shadows). */
  private mainVisible: readonly string[] | null = null;
  private mainFrame = -1;
  private mainCounted = true;
  private readonly listeners = new Set<() => void>();
  /** QA (window.ssRooms.setEnabled): off draws every room, as before HOUSE3 (the comparison in docs/perf/HOUSE3.md). */
  enabled = true;

  setHouse(model: HouseModel | null): void {
    if (this.model === model) return;
    this.model = model;
    this.targetsFrame = -1;
    this.lastCamera = null;
    this.mainVisible = null;
    this.notify();
  }

  get house(): HouseModel | null {
    return this.model;
  }

  setShell(shell: Map<string, Object3D[]> | null): void {
    this.shell = shell ?? new Map();
  }

  setEntities(list: () => ReadonlyArray<readonly [Id, CulledKind]>): void {
    this.entities = list;
  }

  /** A new frame (entity footprints are measured again at its first render). */
  beginFrame(): void {
    this.frame++;
  }

  /** The rooms in view of the main camera (the frame's first main render); null outside a house or before a render. */
  visibleNow(): readonly string[] | null {
    return this.model ? this.mainVisible : null;
  }

  /**
   * True when the character stands only in rooms the main view did not draw last frame (the editor's SMOOTH1 rule
   * treats it as off screen). False outside a house.
   */
  characterCulledNow(id: Id): boolean {
    const model = this.model;
    const visible = this.mainVisible;
    const root = rootOf(id);
    if (!model || !visible || !root) return false;
    const cells = this.characterCells(model, id, root);
    return cells.length > 0 && !cells.some((c) => visible.includes(c));
  }

  /** Called when the main camera's rooms in view change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  /** The rooms `camera` sees (cached while the camera and the house are unchanged). */
  visibleFor(camera: Camera): readonly string[] {
    const model = this.model;
    if (!model) return [];
    if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    if (this.lastCamera === camera && this.lastModel === model && this.lastView.equals(camera.matrixWorld)
      && this.lastProjection.equals(camera.projectionMatrix)) return this.lastVisible;
    this.lastVisible = visibleCellsFor(model, camera);
    this.lastCamera = camera;
    this.lastModel = model;
    this.lastView.copy(camera.matrixWorld);
    this.lastProjection.copy(camera.projectionMatrix);
    return this.lastVisible;
  }

  /**
   * Hides what `camera` cannot see for one render; returns the restore. The frame's first render is its main view
   * (stats; the sun's fit and the lamp shadows follow its rooms, refitted right here, before its shadow maps render).
   */
  begin(camera: Camera): () => void {
    const model = this.model;
    if (!model || this.depth > 0) return noop;
    const visible = this.enabled ? this.visibleFor(camera) : model.cells.map((c) => c.id);
    const main = this.mainFrame !== this.frame;
    if (main) {
      this.mainFrame = this.frame;
      this.mainCounted = false;
      const changed = this.mainVisible === null || !sameList(this.mainVisible, visible);
      this.mainVisible = visible;
      if (changed) this.notify();
    }
    const shown = new Set(visible);
    const casts = castingCells(model, visible);
    const start = this.hidden.length;
    const castStart = this.casting.length;
    for (const [cell, meshes] of this.shell) {
      if (shown.has(cell)) continue;
      const cast = casts === null || casts.has(cell);
      for (const mesh of meshes) this.hide(mesh, cast);
    }
    const targets = this.measure(model);
    let culled = 0;
    for (const target of targets) {
      if (target.cells.length === 0 || target.cells.some((c) => shown.has(c))) continue;
      if (this.hide(target.object, casts === null || target.cells.some((c) => casts.has(c)))) culled++;
    }
    if (main) Object.assign(cellCullingStats, { rooms: model.cells.length, drawn: visible.length, objects: targets.length, culled });
    this.depth++;
    return () => {
      this.depth--;
      this.restore(start, castStart);
    };
  }

  /** True right after the frame's first main render (its stats are the main view's). */
  isMainRender(): boolean {
    if (this.mainFrame !== this.frame || this.mainCounted) return false;
    this.mainCounted = true;
    return true;
  }

  /** Shows what the render in progress hid (shadow maps see everything); returns the re-hide. */
  showForShadows(renderer?: WebGLRenderer): () => void {
    const calls = renderer?.info.render.calls ?? 0;
    const counted = (): void => {
      if (renderer) shadowCalls += renderer.info.render.calls - calls;
    };
    if (this.casting.length === 0) return counted;
    const objects = this.casting.slice();
    for (const object of objects) object.visible = true;
    return () => {
      counted();
      for (const object of objects) object.visible = false;
    };
  }

  private hide(object: Object3D, casts: boolean): boolean {
    if (!object.visible) return false;
    object.visible = false;
    this.hidden.push(object);
    if (casts) this.casting.push(object);
    return true;
  }

  private restore(start: number, castStart: number): void {
    for (let i = this.hidden.length - 1; i >= start; i--) {
      const object = this.hidden[i];
      if (object) object.visible = true;
    }
    this.hidden.length = start;
    this.casting.length = castStart;
  }

  /** Every cullable object and the rooms it touches (once per frame). */
  private measure(model: HouseModel): Target[] {
    if (this.targetsFrame === this.frame) return this.targets;
    this.targetsFrame = this.frame;
    const out: Target[] = [];
    for (const [id, kind] of this.entities()) {
      const root = rootOf(id);
      if (!root) continue;
      const cells = kind === 'character' ? this.characterCells(model, id, root) : this.objectCells(model, root, kind === 'prop');
      if (cells) out.push({ object: root, cells });
    }
    for (const mesh of particleMeshes) {
      if (!mesh.parent) continue;
      const bounds = particleBoundsOf(mesh);
      if (!bounds) continue;
      const { center: c, radius: r } = bounds;
      out.push({ object: mesh, cells: cellsTouching(model, [c.x - r, c.z - r, c.x + r, c.z + r]) });
    }
    this.targets = out;
    return out;
  }

  private characterCells(model: HouseModel, id: Id, root: Object3D): readonly string[] {
    const runtime = characterRuntimes.get(id);
    const bones = runtime ? characterParts(runtime).bones : [];
    if (bones.length > 0) characterSphere(bones, sphere);
    else {
      root.getWorldPosition(sphere.center);
      sphere.radius = 1.5;
    }
    const { center: c, radius: r } = sphere;
    return cellsTouching(model, [c.x - r, c.z - r, c.x + r, c.z + r]);
  }

  /** Props (cached while they hold still) and blankets: the world box of what they draw, plus a margin. */
  private objectCells(model: HouseModel, root: Object3D, cacheable: boolean): readonly string[] | null {
    const known = cacheable ? this.cache.get(root) : undefined;
    if (known && known.children === root.children.length && sameMatrix(known.matrix, root.matrixWorld.elements)) return known.cells;
    box.setFromObject(root);
    const margin = cacheable ? 0.05 : 0.5;
    if (box.isEmpty()) {
      root.getWorldPosition(point);
      box.min.copy(point);
      box.max.copy(point);
    }
    const cells = cellsTouching(model, [box.min.x - margin, box.min.z - margin, box.max.x + margin, box.max.z + margin]);
    if (cacheable) this.cache.set(root, { matrix: Float64Array.from(root.matrixWorld.elements), children: root.children.length, cells });
    return cells;
  }
}

/** The rooms of `model` a camera sees (its world matrix must be current). */
export function visibleCellsFor(model: HouseModel, camera: Camera): string[] {
  frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  frustum.planes.forEach((plane, i) => {
    const target = planes[i];
    if (!target) return;
    const normal = target.normal as [number, number, number];
    normal[0] = plane.normal.x;
    normal[1] = plane.normal.y;
    normal[2] = plane.normal.z;
    target.constant = plane.constant;
  });
  camera.getWorldPosition(point);
  return visibleCells(model, [point.x, point.y, point.z], planes);
}

function noop(): void {}

/** The rooms whose hidden objects still cast shadows: every room (null) or, with 'near', those one opening away. */
function castingCells(model: HouseModel, visible: readonly string[]): Set<string> | null {
  if (resolveProfile().houseShadowCasters === 'all') return null;
  const out = new Set(visible);
  for (const id of visible) for (const next of model.links.get(id) ?? []) out.add(next);
  return out;
}

/** Draw calls of the shadow renders inside the main render in progress. */
let shadowCalls = 0;

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function sameMatrix(a: Float64Array, b: readonly number[]): boolean {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
}

export const cellCulling = new CellCulling();

const installed = new WeakSet<WebGLRenderer>();

/** Wraps the renderer's render once: renders of `mainScene()` with a house loaded hide what their camera cannot see. */
export function installCellCulling(renderer: WebGLRenderer, mainScene: () => Scene | null): void {
  if (installed.has(renderer)) return;
  installed.add(renderer);
  const original = renderer.render.bind(renderer);
  renderer.render = (scene: Object3D, camera: Camera): void => {
    if (!cellCulling.house || scene !== mainScene()) {
      original(scene, camera);
      return;
    }
    const restore = cellCulling.begin(camera);
    const calls = renderer.info.render.calls;
    shadowCalls = 0;
    try {
      original(scene, camera);
    } finally {
      restore();
    }
    if (cellCulling.isMainRender()) {
      cellCullingStats.shadowDraws = shadowCalls;
      cellCullingStats.mainDraws = renderer.info.render.calls - calls - shadowCalls;
    }
  };
}

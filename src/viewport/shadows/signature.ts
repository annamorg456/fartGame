// Change detection for the shadow cache (PERF2, SPEC §45.2): what a shadow map depends on that the CPU can see, split
// into structure (ids, layers, geometry and attribute versions, material, sides, alpha test, maps, instances: hashed
// exactly) and continuous values (world matrices, light and shadow-camera parameters: compared with a tolerance
// against the values at the last change, so slow drift adds up instead of flickering across a rounding boundary).
// - CasterTracker: every shown shadow caster and every shown bone (skinning and the SMOOTH1 deform pass read them),
//   walked once per frame. Morph weights are left out: they change with the document or the playhead (both bump the
//   cache's epoch) or with blinks, whose eyelid shadows are not worth a map update.
// - lightVersion: the light's world matrix, its target, map size, shadow camera and whether its shadow is on.
// GPU-only motion (soft-tissue springs, breathing) is not visible here: the cache keeps rendering for a few frames
// after a change so such tails settle into the maps (cache.ts). React-free.
import type {
  Bone, DirectionalLight, InstancedMesh, Light, LightShadow, Material, Matrix4, Mesh, Object3D, OrthographicCamera,
  PerspectiveCamera, PointLight, SpotLight,
} from 'three';

/** A light that may have a shadow (three's base Light type has none). */
export type ShadowLight = Light & { shadow?: LightShadow };

/** three numbers every material at runtime (the typings leave `id` out). */
const idOf = (material: Material): number => (material as Material & { id: number }).id;

/**
 * Largest change that does not count (m for positions; matrix rotation and scale terms alike): 0.5 mm, a tenth of a
 * 2048² shadow texel across a room.
 */
export const SHADOW_TOLERANCE = 5e-4;

let h = 0;
let values = new Float64Array(4096);
let n = 0;

const mixInt = (x: number): void => {
  h = Math.imul(h ^ (x | 0), 16777619);
};

function push(v: number): void {
  if (n >= values.length) {
    const grown = new Float64Array(values.length * 2);
    grown.set(values);
    values = grown;
  }
  values[n++] = v;
}

/** The affine part of a matrix (the last row is always 0 0 0 1 here). */
function pushMatrix(m: Matrix4): void {
  const e = m.elements;
  for (let i = 0; i < 15; i++) if ((i & 3) !== 3) push(e[i]!);
}

function begin(): void {
  h = 2166136261 | 0;
  n = 0;
}

/** Values compared against the last change: a version that only moves when something really changed. */
export class ChangeTracker {
  private ref = new Float64Array(0);
  private refCount = -1;
  private refHash = NaN;
  version = 0;

  /** This frame's structure hash and values; bumps the version when either differs (values beyond `tolerance`). */
  update(hash: number, current: Float64Array, count: number, tolerance = SHADOW_TOLERANCE): number {
    let changed = hash !== this.refHash || count !== this.refCount;
    for (let i = 0; !changed && i < count; i++) changed = Math.abs(current[i]! - this.ref[i]!) > tolerance;
    if (changed) {
      if (this.ref.length < count) this.ref = new Float64Array(Math.max(count, this.ref.length * 2));
      this.ref.set(current.subarray(0, count));
      this.refCount = count;
      this.refHash = hash;
      this.version++;
    }
    return this.version;
  }
}

/**
 * What of a material a shadow map sees: which material, shown or not, its sides, alpha test and maps. Not `version`:
 * three bumps it twice per render for every double-sided transparent material (it draws back and front faces in two
 * passes), which would make every frame with glass in view a change.
 */
function mixMaterial(material: Material | Material[]): void {
  if (Array.isArray(material)) for (const m of material) mixMaterial(m);
  else {
    mixInt(idOf(material));
    mixInt(material.visible ? 1 : 0);
    mixInt(material.side);
    mixInt(material.shadowSide ?? -1);
    mixInt(Math.round(material.alphaTest * 1000));
    const maps = material as Material & { map?: { id: number } | null; alphaMap?: { id: number } | null };
    mixInt(maps.map?.id ?? -1);
    mixInt(maps.alphaMap?.id ?? -1);
  }
}

function addCaster(o: Mesh): void {
  mixInt(o.id);
  mixInt(o.layers.mask);
  pushMatrix(o.matrixWorld);
  const g = o.geometry;
  mixInt(g.id);
  const position = g.getAttribute('position') as { version?: number } | undefined;
  mixInt(position?.version ?? 0);
  mixInt(g.index?.version ?? 0);
  mixInt(g.drawRange.start);
  mixInt(Number.isFinite(g.drawRange.count) ? g.drawRange.count : -1);
  mixMaterial(o.material);
  if (o.customDepthMaterial) mixInt(idOf(o.customDepthMaterial));
  const instanced = o as InstancedMesh;
  if (instanced.isInstancedMesh) {
    mixInt(instanced.count);
    mixInt(instanced.instanceMatrix.version);
  }
}

const isCaster = (o: Object3D): boolean =>
  o.castShadow && ((o as Mesh).isMesh || (o as { isPoints?: boolean }).isPoints === true || (o as { isLine?: boolean }).isLine === true);

function walk(o: Object3D): void {
  if (!o.visible) return;
  if ((o as Bone).isBone) {
    mixInt(o.id);
    pushMatrix(o.matrixWorld);
  } else if (isCaster(o)) addCaster(o as Mesh);
  const children = o.children;
  for (let i = 0; i < children.length; i++) walk(children[i]!);
}

/** The casters of one scene: a version that moves when a shown caster or bone changed. */
export class CasterTracker {
  private readonly tracker = new ChangeTracker();

  /** Walks `root` (the scene) seen through camera layers `layers`; returns the casters' version. */
  update(root: Object3D, layers: number): number {
    begin();
    mixInt(layers);
    walk(root);
    return this.tracker.update(h, values, n);
  }

  /** PERF5: only the casters and bones under `roots` (the dragged entities while the shadows are frozen). */
  updateRoots(roots: readonly Object3D[], layers: number): number {
    begin();
    mixInt(layers);
    for (const root of roots) walk(root);
    return this.tracker.update(h, values, n);
  }
}

const lightTrackers = new WeakMap<Light, ChangeTracker>();

/** A version of what one light's map depends on besides its casters. */
export function lightVersion(light: ShadowLight): number {
  begin();
  pushMatrix(light.matrixWorld);
  const target = (light as DirectionalLight | SpotLight).target as Object3D | undefined;
  if (target) {
    const e = target.matrixWorld.elements;
    push(e[12]!);
    push(e[13]!);
    push(e[14]!);
  }
  const shadow = light.shadow;
  if (shadow) {
    mixInt(shadow.mapSize.x);
    mixInt(shadow.mapSize.y);
    mixInt(shadow.intensity > 0 ? 1 : 0);
    push((shadow as LightShadow & { focus?: number }).focus ?? 1);
    const camera = shadow.camera as OrthographicCamera & PerspectiveCamera;
    push(camera.near);
    push(camera.far);
    if ((camera as OrthographicCamera).isOrthographicCamera) {
      push(camera.left);
      push(camera.right);
      push(camera.top);
      push(camera.bottom);
    }
  }
  const spot = light as SpotLight;
  if (spot.isSpotLight) {
    push(spot.angle);
    push(spot.distance);
  }
  const point = light as PointLight;
  if (point.isPointLight) push(point.distance);
  let tracker = lightTrackers.get(light);
  if (!tracker) lightTrackers.set(light, (tracker = new ChangeTracker()));
  return tracker.update(h, values, n);
}

/** Debugging: a hash of every shown caster and bone under `root`, by a readable path (ssShadows.parts()). */
export function casterSignatureParts(root: Object3D): Map<string, number> {
  const out = new Map<string, number>();
  const visit = (o: Object3D, path: string): void => {
    if (!o.visible) return;
    const name = `${path}/${o.name || o.type}#${o.id}`;
    if ((o as Bone).isBone || isCaster(o)) {
      begin();
      if ((o as Bone).isBone) pushMatrix(o.matrixWorld);
      else addCaster(o as Mesh);
      for (let i = 0; i < n; i++) mixInt(Math.round(values[i]! / SHADOW_TOLERANCE));
      out.set(name, h);
    }
    for (const child of o.children) visit(child, name);
  };
  visit(root, '');
  return out;
}

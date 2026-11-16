// Auto placement (SPEC §33.3, ATT2): where a character lands when there is no predefined anchor. Geometry on the target's
// real mesh (raycasts, never the bounding box): Sit / Lay / Stand on / Kneel cast a ray straight down from 0.5 m above the
// top at the clicked point (or the top center); Sit inside looks for the inner floor (hollow.ts); Lean casts a horizontal
// ray at chest height toward the target; the floor is where the character stands. The result is a frame in world space
// (point, up = surface normal, forward = facing); the caller converts it into target space (worldFrameToLocal).
// three.js only (Raycaster, matrices), no React, no scene graph lookups: the caller passes a CastRay over the meshes.
import { Matrix3, Matrix4, type Mesh, type Object3D, Quaternion, Raycaster, Vector3 } from 'three';
import { defaultFacing, leanFacing } from './facing.ts';
import { findInnerFloor, insidePose } from './hollow.ts';
import type { AttachmentPose, AutoFrame } from './model.ts';
import { byDistance, type Opening, openingsToWorld, probeFor, type WorldOpening } from './openings.ts';

type Vec3 = [number, number, number];

export interface RayHit {
  point: Vec3;
  /** Geometric face normal in world space (not flipped toward the ray). */
  normal: Vec3;
  distance: number;
  object?: Object3D;
  /** Vertex indices of the hit triangle (skin weights of character targets). */
  face?: { a: number; b: number; c: number };
}

/** Every hit along a ray (world space), nearest first. */
export type CastRay = (origin: Vec3, direction: Vec3, far?: number) => RayHit[];

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** The six actions of the action bar and the context menu. */
export const ATTACH_ACTIONS = ['sit', 'sit-inside', 'lay', 'stand-on', 'kneel', 'lean'] as const;
export type AttachAction = (typeof ATTACH_ACTIONS)[number];

export const ACTION_LABELS: Record<AttachAction, string> = {
  sit: 'Sit', 'sit-inside': 'Sit inside', lay: 'Lay', 'stand-on': 'Stand on', kneel: 'Kneel', lean: 'Lean',
};

/** Pose families each action offers (the action bar's pose dropdown); the first is the default after "Auto". */
export const ACTION_FAMILIES: Record<AttachAction, readonly AttachmentPose[]> = {
  sit: ['sit', 'sit-cross-legged', 'sit-legs-dangling'],
  'sit-inside': ['crouch-inside', 'sit'],
  lay: ['lay-back', 'lay-front', 'lay-side'],
  'stand-on': ['stand-on'],
  kneel: ['kneel'],
  lean: ['lean'],
};

/** Predefined anchor types (§8.1) compatible with each action; the others always use auto placement. */
export const ACTION_ANCHOR_TYPES: Record<AttachAction, readonly string[]> = {
  sit: ['sit', 'sit_edge'], 'sit-inside': [], lay: ['lie_back', 'lie_side'], 'stand-on': [], kneel: [], lean: ['lean'],
};

/** The action a pose family belongs to (the action bar highlights it). */
export function actionOfPose(pose: AttachmentPose): AttachAction {
  if (pose === 'crouch-inside') return 'sit-inside';
  for (const action of ATTACH_ACTIONS) if (ACTION_FAMILIES[action].includes(pose)) return action;
  return 'sit';
}

/** The down ray starts this far above the target's top. */
export const ABOVE_TOP = 0.5;
/** Normals tilted more than this from vertical use world up instead (§33.3). */
export const MAX_TILT_DEG = 60;
/**
 * Auto pose by surface height for Sit (§33.3): below LOW cross-legged, above HIGH legs dangling. QR1: LOW is 8 cm (the
 * floor, a rug, a flat cushion); low seats above it keep the sit family and the Fit layer (§43.1) bends the legs.
 */
export const SIT_LOW = 0.08;
export const SIT_HIGH = 0.6;

const UP: Vec3 = [0, 1, 0];

/** Auto pose for Sit by the height of the attach point above the floor. */
export function sitPoseForHeight(height: number): AttachmentPose {
  if (height < SIT_LOW) return 'sit-cross-legged';
  if (height <= SIT_HIGH) return 'sit';
  return 'sit-legs-dangling';
}

const len = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
const norm = (v: Vec3): Vec3 => {
  const l = len(v);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
};
const r5 = (v: number): number => {
  const x = Math.round(v * 1e5) / 1e5;
  return Object.is(x, -0) ? 0 : x;
};
const round = (v: Vec3): Vec3 => [r5(v[0]), r5(v[1]), r5(v[2])];

/** The frame's up from a face normal: flipped to point up, world up when tilted more than 60° (walls, undersides). */
export function surfaceUp(normal: Vec3, maxTiltDeg = MAX_TILT_DEG): Vec3 {
  let n = norm(normal);
  if (n[1] < 0) n = [r5(-n[0]), r5(-n[1]), r5(-n[2])];
  return n[1] >= Math.cos((maxTiltDeg * Math.PI) / 180) - 1e-9 ? n : [...UP];
}

/** First hit of a down ray at (x, z) from 0.5 m above the top, or null. */
export function downHit(cast: CastRay, bounds: Bounds, x: number, z: number): RayHit | null {
  const fromY = bounds.max[1] + ABOVE_TOP;
  return cast([x, fromY, z], [0, -1, 0], fromY - bounds.min[1] + 1)[0] ?? null;
}

/** Sit on / Lay on / Stand on / Kneel: the first surface under the point (or the top center). */
export function topSurface(cast: CastRay, bounds: Bounds, at?: Vec3 | null): { point: Vec3; up: Vec3; hit: RayHit } | null {
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const cz = (bounds.min[2] + bounds.max[2]) / 2;
  const tries: Array<[number, number]> = at ? [[at[0], at[2]], [cx, cz]] : [[cx, cz]];
  for (const [x, z] of tries) {
    const hit = downHit(cast, bounds, x, z);
    if (hit) return { point: hit.point, up: surfaceUp(hit.normal), hit };
  }
  return null;
}

/**
 * Lean: a horizontal ray at chest height from the character toward the target (or the clicked point). The back goes
 * against the hit, facing away from the surface. A target lower than the chest is tried at its own middle height; the
 * frame stays at chest height so the feet stay on the floor.
 */
export function leanSurface(cast: CastRay, chest: Vec3, toward: Vec3, bounds?: Bounds): { point: Vec3; forward: Vec3 } | null {
  const heights = [chest[1]];
  if (bounds) heights.push((bounds.min[1] + bounds.max[1]) / 2);
  for (const y of heights) {
    const dir: Vec3 = [toward[0] - chest[0], 0, toward[2] - chest[2]];
    if (Math.hypot(dir[0], dir[2]) < 1e-6) return null;
    const hit = cast([chest[0], y, chest[2]], norm(dir), 50)[0];
    if (!hit) continue;
    const forward = leanFacing(hit.normal, [chest[0] - hit.point[0], 0, chest[2] - hit.point[2]]);
    return { point: [hit.point[0], chest[1], hit.point[2]], forward };
  }
  return null;
}

export interface AutoPlaceInput {
  action: AttachAction;
  /** The user's pose override (null/undefined = auto). */
  pose?: AttachmentPose | null | undefined;
  cast: CastRay;
  /** World bounds of the target's meshes. */
  bounds: Bounds;
  /** The clicked point (world), when placed from the context menu. */
  at?: Vec3 | null | undefined;
  /** The target's origin (world): hollow props are built around it, so Sit inside looks there before the box center. */
  origin?: Vec3 | null | undefined;
  /** Hollow metadata in world heights (sit inside fallback and rim). */
  hollow?: { rimY: number; floorY: number } | null | undefined;
  /** Horizontal axes of the target (world) for the opening width; default world X and Z. */
  axes?: [Vec3, Vec3] | undefined;
  /** BOX1: the target's round holes in world (Sit inside goes through the one nearest the click or the character). */
  openings?: readonly WorldOpening[] | null | undefined;
  /** The target's declared front in world (default facing), or null. */
  front?: Vec3 | null | undefined;
  /** The active camera position (default facing when there is no front). */
  camera?: Vec3 | null | undefined;
  /** The character's floor position (world) and the height of its lean contact above its root. */
  character: { position: Vec3; chestHeight: number };
  floorY?: number;
}

export interface AutoPlacement {
  /** The attach frame in world space. */
  frame: AutoFrame;
  pose: AttachmentPose;
  /** Sit inside found no inner floor (a closed object, a lid): sits on top instead. */
  fellBack?: 'sit-on';
  /** The hit that produced the frame (character targets: skin weights of its triangle). */
  hit?: RayHit;
}

function inside(b: Bounds, p: Vec3): boolean {
  return p[0] >= b.min[0] && p[0] <= b.max[0] && p[2] >= b.min[2] && p[2] <= b.max[2];
}

function facingAt(input: AutoPlaceInput, point: Vec3, up: Vec3): Vec3 {
  const toCamera: Vec3 | null = input.camera ? [input.camera[0] - point[0], input.camera[1] - point[1], input.camera[2] - point[2]] : null;
  return defaultFacing({ up, front: input.front ?? null, toCamera });
}

function familyFor(input: AutoPlaceInput, fallback: AttachmentPose): AttachmentPose {
  const pose = input.pose;
  return pose && ACTION_FAMILIES[input.action].includes(pose) ? pose : fallback;
}

/** Auto placement for one action on one target (world space), or null when the ray finds nothing. */
export function autoPlace(input: AutoPlaceInput): AutoPlacement | null {
  const floorY = input.floorY ?? 0;
  if (input.action === 'lean') {
    const p = input.character.position;
    const chest: Vec3 = [p[0], floorY + input.character.chestHeight, p[2]];
    const b = input.bounds;
    const toward: Vec3 = input.at ?? [(b.min[0] + b.max[0]) / 2, chest[1], (b.min[2] + b.max[2]) / 2];
    const lean = leanSurface(input.cast, chest, toward, input.bounds);
    if (!lean) return null;
    return { frame: { position: round(lean.point), normal: [...UP], forward: round(lean.forward) }, pose: 'lean' };
  }
  if (input.action === 'sit-inside') {
    const through = throughOpening(input);
    if (through) return through;
    const points: Array<[number, number]> = [];
    if (input.at) points.push([input.at[0], input.at[2]]);
    if (input.origin && inside(input.bounds, input.origin)) points.push([input.origin[0], input.origin[2]]);
    const inner = findInnerFloor(input.cast, input.bounds, { hollow: input.hollow, axes: input.axes, points });
    if (inner) {
      const up = surfaceUp(inner.normal);
      const pose = familyFor(input, insidePose(inner.depth, inner.opening));
      return { frame: { position: round(inner.point), normal: round(up), forward: round(facingAt(input, inner.point, up)) }, pose };
    }
    const top = autoPlace({ ...input, action: 'sit', pose: null });
    return top ? { ...top, fellBack: 'sit-on' } : null;
  }
  const surface = topSurface(input.cast, input.bounds, input.at);
  if (!surface) return null;
  const { point, up, hit } = surface;
  let pose: AttachmentPose;
  if (input.action === 'sit') pose = familyFor(input, sitPoseForHeight(point[1] - floorY));
  else if (input.action === 'lay') pose = familyFor(input, 'lay-back');
  else pose = input.action === 'kneel' ? 'kneel' : 'stand-on';
  return { frame: { position: round(point), normal: round(up), forward: round(facingAt(input, point, up)) }, pose, hit };
}

/**
 * BOX1: Sit inside through the opening nearest the click (or the character), then the others. A side opening faces the
 * character toward it (peeking out); a top opening keeps the default facing.
 */
function throughOpening(input: AutoPlaceInput): AutoPlacement | null {
  const from = input.at ?? [input.character.position[0], (input.bounds.min[1] + input.bounds.max[1]) / 2, input.character.position[2]];
  for (const opening of byDistance(input.openings ?? [], from)) {
    const inner = findInnerFloor(input.cast, input.bounds, {
      hollow: input.hollow, axes: input.axes, points: [probeFor(opening, input.origin)], centerFallback: false,
    });
    if (!inner) continue;
    const up = surfaceUp(inner.normal);
    const side = opening.face !== 'top' ? norm([opening.normal[0], 0, opening.normal[2]]) : null;
    const forward = side ?? facingAt(input, inner.point, up);
    const pose = familyFor(input, insidePose(inner.depth, inner.opening));
    return { frame: { position: round(inner.point), normal: round(up), forward: round(forward) }, pose };
  }
  return null;
}

/** The floor target: where the character stands (or the clicked floor point), facing the camera. */
export function floorPlace(input: Pick<AutoPlaceInput, 'action' | 'pose' | 'at' | 'camera' | 'character'>): AutoPlacement {
  const p = input.at ?? input.character.position;
  const point: Vec3 = [p[0], 0, p[2]];
  const toCamera: Vec3 | null = input.camera ? [input.camera[0] - point[0], 0, input.camera[2] - point[2]] : null;
  const forward = defaultFacing({ up: UP, front: null, toCamera });
  const fallback: AttachmentPose = input.action === 'sit' || input.action === 'sit-inside'
    ? 'sit-cross-legged' : input.action === 'lay' ? 'lay-back' : input.action === 'kneel' ? 'kneel' : input.action === 'lean' ? 'lean' : 'stand-on';
  const pose = input.pose && ACTION_FAMILIES[input.action].includes(input.pose) ? input.pose : fallback;
  return { frame: { position: round(point), normal: [...UP], forward: round(forward) }, pose };
}

/**
 * A world-space frame converted into a target's local space, so attachFrameMatrix (resolve.ts) gives it back: the point
 * through the inverse world matrix (scale included), the normal scaled (it is divided by the scale on the way back),
 * forward divided by the scale (multiplied on the way back).
 */
export function worldFrameToLocal(targetWorld: Matrix4, frame: AutoFrame): AutoFrame {
  const q = new Quaternion();
  const s = new Vector3();
  targetWorld.decompose(new Vector3(), q, s);
  const position = new Vector3(...frame.position).applyMatrix4(new Matrix4().copy(targetWorld).invert());
  const inverse = q.invert();
  const n = new Vector3(...frame.normal).applyQuaternion(inverse);
  const f = new Vector3(...frame.forward).applyQuaternion(inverse);
  const sx = s.x || 1;
  const sy = s.y || 1;
  const sz = s.z || 1;
  const normal = norm([n.x * sx, n.y * sy, n.z * sz]);
  const forward = norm([f.x / sx, f.y / sy, f.z / sz]);
  return {
    position: round([position.x, position.y, position.z]), normal: round(normal), forward: round(forward),
    ...(frame.bone ? { bone: frame.bone } : {}),
  };
}

/** Asset metadata the auto placement reads (ATT3 manifest fields, local to the asset root). */
export interface TargetMeta {
  hollow?: { rimHeight: number; innerFloorHeight: number } | undefined;
  front?: Vec3 | undefined;
  /** BOX1: round holes (manifest `openings`). */
  openings?: readonly Opening[] | undefined;
}

/** The target's metadata in world: hollow heights, declared front, horizontal axes and origin (autoPlace inputs). */
export function describeTarget(world: Matrix4, meta: TargetMeta = {}): Pick<AutoPlaceInput, 'hollow' | 'front' | 'axes' | 'origin' | 'openings'> {
  const heightAt = (y: number): number => new Vector3(0, y, 0).applyMatrix4(world).y;
  const axis = (x: number, z: number): Vec3 => {
    const d = new Vector3(x, 0, z).transformDirection(world);
    d.y = 0;
    return d.lengthSq() > 1e-8 ? round([d.normalize().x, 0, d.z]) : [x, 0, z];
  };
  const front = meta.front ? new Vector3(...meta.front).transformDirection(world) : null;
  const origin = new Vector3().setFromMatrixPosition(world);
  return {
    hollow: meta.hollow ? { rimY: heightAt(meta.hollow.rimHeight), floorY: heightAt(meta.hollow.innerFloorHeight) } : null,
    front: front ? round([front.x, front.y, front.z]) : null,
    axes: [axis(1, 0), axis(0, 1)],
    origin: [origin.x, origin.y, origin.z],
    openings: meta.openings?.length ? openingsToWorld(world, meta.openings) : null,
  };
}

/** Bone index with the highest summed skin weight over a triangle's vertices (4 influences per vertex), or null. */
export function dominantBone(indices: ReadonlyArray<number>, weights: ReadonlyArray<number>): number | null {
  const sum = new Map<number, number>();
  for (let i = 0; i < Math.min(indices.length, weights.length); i++) {
    const w = weights[i] ?? 0;
    if (w <= 0) continue;
    const bone = indices[i] ?? 0;
    sum.set(bone, (sum.get(bone) ?? 0) + w);
  }
  let best: number | null = null;
  let bestW = 0;
  for (const [bone, w] of sum) {
    if (w > bestW || (w === bestW && best !== null && bone < best)) {
      best = bone;
      bestW = w;
    }
  }
  return best;
}

const raycaster = new Raycaster();
const normalMatrix = new Matrix3();

/** A CastRay over objects (recursive). Invisible objects and `userData.noPick` meshes are skipped. */
export function meshCaster(objects: readonly Object3D[]): CastRay {
  return (origin, direction, far = 100) => {
    raycaster.set(new Vector3(...origin), new Vector3(...direction).normalize());
    raycaster.near = 0;
    raycaster.far = far;
    (raycaster as Raycaster & { firstHitOnly?: boolean }).firstHitOnly = false;
    const out: RayHit[] = [];
    for (const hit of raycaster.intersectObjects([...objects], true)) {
      if (!hit.face || hit.object.userData.noPick || !visible(hit.object)) continue;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      const n = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
      out.push({
        point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z], distance: hit.distance, object: hit.object,
        face: { a: hit.face.a, b: hit.face.b, c: hit.face.c },
      });
    }
    return out.sort((a, b) => a.distance - b.distance);
  };
}

function visible(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** World bounds of meshes (skinned meshes measured in their current pose). */
export function meshBounds(meshes: readonly Mesh[]): Bounds | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const v = new Vector3();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const position = mesh.geometry.getAttribute('position');
    if (!position) continue;
    const step = Math.max(1, Math.floor(position.count / 4000));
    for (let i = 0; i < position.count; i += step) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      for (let k = 0; k < 3; k++) {
        const c = v.getComponent(k);
        if (c < min[k]!) min[k] = c;
        if (c > max[k]!) max[k] = c;
      }
    }
  }
  return min[0] <= max[0] ? { min, max } : null;
}

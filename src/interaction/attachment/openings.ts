// Openings of hollow props (BOX1, SPEC §37.2): the round holes of the prank boxes, from the manifest's
// `openings [{ face, center, radius }]` (local axes: Y up, +Z front; center on the outer surface).
// - Sit inside (§33.3) looks for the inner floor behind the opening nearest the click (or the character) instead of
//   the box center, so the double box's solid middle does not block it. A top opening is probed straight down through
//   its center; a side opening from its own height (under the lid), pushed inward to the plane through the origin.
// - Head through hole: the character goes inside under a top hole; the pose (`sit-cross-legged`, `kneel`,
//   `crouch-inside`) is chosen so the top of the head ends 10–25 cm above the lid, the rest goes into the Up offset;
//   follow-up #44: the body shifts so the head (not the seat point) is under the hole, among the poses that then fit.
// Pure geometry (world space) over a CastRay; three.js only for the local → world conversion. No React.
import { type Matrix4, Quaternion, Vector3 } from 'three';
import type { Bounds, CastRay } from './autoPlace.ts';
import { defaultFacing } from './facing.ts';
import { innerFloorHit } from './hollow.ts';
import type { AutoFrame } from './model.ts';

type Vec3 = [number, number, number];

export type OpeningFace = 'top' | 'front' | 'back' | 'left' | 'right';

/** A manifest opening (local axes, unscaled). */
export interface Opening {
  face: OpeningFace;
  center: Vec3;
  radius: number;
}

/** An opening in world space: center on the outer surface, outward unit normal, scaled radius. */
export interface WorldOpening {
  face: OpeningFace;
  center: Vec3;
  normal: Vec3;
  radius: number;
}

/** A probe for the inner floor: (x, z), plus the ray's start height for side openings (under the lid). */
export type FloorProbe = [number, number] | [number, number, number];

export const FACE_NORMALS: Readonly<Record<OpeningFace, Vec3>> = {
  top: [0, 1, 0], front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0],
};

const r4 = (v: number): number => {
  const x = Math.round(v * 10000) / 10000;
  return Object.is(x, -0) ? 0 : x;
};
const round = (v: Vec3): Vec3 => [r4(v[0]), r4(v[1]), r4(v[2])];
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Manifest openings in world space (the radius scales with the mean scale of the face's plane). */
export function openingsToWorld(world: Matrix4, openings: readonly Opening[]): WorldOpening[] {
  const s = new Vector3();
  world.decompose(new Vector3(), new Quaternion(), s);
  return openings.map((o) => {
    const c = new Vector3(...o.center).applyMatrix4(world);
    const n = new Vector3(...FACE_NORMALS[o.face]).transformDirection(world);
    const k = o.face === 'top' ? (s.x + s.z) / 2 : o.face === 'front' || o.face === 'back' ? (s.x + s.y) / 2 : (s.y + s.z) / 2;
    return { face: o.face, center: round([c.x, c.y, c.z]), normal: round([n.x, n.y, n.z]), radius: r4(o.radius * Math.abs(k)) };
  });
}

/** Openings nearest first from a point (the click, or the character); without a point the metadata order. */
export function byDistance<T extends { center: Vec3 }>(openings: readonly T[], from: Vec3 | null | undefined): T[] {
  if (!from) return [...openings];
  return openings.map((o, i) => ({ o, i, d: dist(o.center, from) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.o);
}

/**
 * Where to look for the inner floor behind an opening. Top: straight down through its center. Side: the center pushed
 * inward along the face normal to the vertical plane through `origin` (hollow props are built around their origin;
 * without one, by 0.3 m), the ray starting at the opening's height so the lid does not stop it.
 */
export function probeFor(opening: WorldOpening, origin: Vec3 | null | undefined): FloorProbe {
  const [cx, cy, cz] = opening.center;
  if (opening.face === 'top') return [cx, cz];
  const nx = opening.normal[0];
  const nz = opening.normal[2];
  const l = Math.hypot(nx, nz) || 1;
  const ux = nx / l;
  const uz = nz / l;
  const depth = origin ? (cx - origin[0]) * ux + (cz - origin[2]) * uz : 0.3;
  const inset = Math.max(opening.radius, depth);
  return [r4(cx - ux * inset), r4(cz - uz * inset), cy];
}

/** Head through hole: head top above the lid within this band (m). */
export const HEAD_BAND: readonly [number, number] = [0.1, 0.25];

/** The poses Head through hole chooses from, in order of preference (SPEC §37.2). */
export const HEAD_POSES = ['sit-cross-legged', 'kneel', 'crouch-inside'] as const;
export type HeadPose = (typeof HEAD_POSES)[number];

/**
 * Head top above the seat point as a fraction of the standing height (anthropometric estimates: sitting height is
 * about 0.52 of the stature; kneeling, knees to head top about 0.70; follow-up #44: a crouch rests on its soles, soles
 * to head top about 0.50 on the B9 crouch, measured on the skinned bodies).
 */
export const HEAD_TOP_RATIO: Readonly<Record<HeadPose, number>> = { 'sit-cross-legged': 0.52, kneel: 0.7, 'crouch-inside': 0.5 };

/** Sinking through the inner floor costs this much more per meter than floating above it. */
export const SINK_COST = 2;

export function headHeights(standingHeight: number): Record<HeadPose, number> {
  const h = standingHeight > 0.3 ? standingHeight : 1.7;
  return {
    'sit-cross-legged': h * HEAD_TOP_RATIO['sit-cross-legged'], kneel: h * HEAD_TOP_RATIO.kneel,
    'crouch-inside': h * HEAD_TOP_RATIO['crouch-inside'],
  };
}

/**
 * Follow-up #44: where the head and the pelvis are horizontally relative to a pose's seat point, in the character's
 * frame ([left, forward], m). Head through hole shifts the body by -head so the head comes up through the hole's center
 * (the kneel's seat point is its front knee, about 0.29 m ahead of the head; the crouch's head is 0.55 m ahead of its pelvis).
 */
export interface HeadLayout {
  head: [number, number];
  pelvis: [number, number];
}

/**
 * HeadLayout as fractions of the standing height, measured on the B9 clips at time 0 (both bodies agree within 0.012).
 * Follow-up #44 round 4: kneel and sit-cross-legged re-measured after their re-keys (the kneel's seat point is now its
 * front knee, about 0.29 m ahead of the head; it was 0.24 m beside it).
 */
export const HEAD_LAYOUT_RATIO: Readonly<Record<HeadPose, HeadLayout>> = {
  'sit-cross-legged': { head: [0.015, 0.021], pelvis: [0, 0.018] },
  kneel: { head: [-0.036, -0.168], pelvis: [-0.06, -0.228] },
  'crouch-inside': { head: [0.011, 0.34], pelvis: [0, 0.018] },
};

/** The layout estimates for a standing height (the app measures them on the character's own skeleton instead). */
export function headLayouts(standingHeight: number): Record<HeadPose, HeadLayout> {
  const h = standingHeight > 0.3 ? standingHeight : 1.7;
  const scale = (l: HeadLayout): HeadLayout => ({ head: [l.head[0] * h, l.head[1] * h], pelvis: [l.pelvis[0] * h, l.pelvis[1] * h] });
  return {
    'sit-cross-legged': scale(HEAD_LAYOUT_RATIO['sit-cross-legged']), kneel: scale(HEAD_LAYOUT_RATIO.kneel),
    'crouch-inside': scale(HEAD_LAYOUT_RATIO['crouch-inside']),
  };
}

/** With the head centered under the hole, the pelvis stays at least this far inside the target's outline (m). */
export const FIT_MARGIN = 0.12;

export interface HeadChoice {
  pose: HeadPose;
  /** The Up/Down offset (m) that brings the head top into the band (0 when the pose already lands in it). */
  offset: number;
  /** Head top above the lid after the offset (m). */
  above: number;
}

/**
 * The pose whose head top lands 10–25 cm above the lid (`lid` = lid top above the inner floor), the remainder as an Up
 * offset to the nearest band edge. In-band poses win in order; otherwise the smallest correction, sinking (a negative
 * offset, through the inner floor) costing SINK_COST times more than floating.
 */
export function chooseHeadPose(heights: Partial<Record<HeadPose, number>>, lid: number, band: readonly [number, number] = HEAD_BAND): HeadChoice {
  let best: (HeadChoice & { cost: number }) | null = null;
  for (const pose of HEAD_POSES) {
    const head = heights[pose];
    if (head === undefined || !Number.isFinite(head)) continue;
    const above = head - lid;
    const target = Math.min(band[1], Math.max(band[0], above));
    const offset = target - above;
    const cost = offset >= 0 ? offset : -offset * SINK_COST;
    if (!best || cost < best.cost - 1e-9) best = { pose, offset: r4(offset), above: r4(target), cost };
  }
  if (!best) return { pose: 'sit-cross-legged', offset: 0, above: 0 };
  return { pose: best.pose, offset: best.offset, above: best.above };
}

/** Top openings without another character's attach point inside them (horizontally, within the radius). */
export function freeOpenings(openings: readonly WorldOpening[], occupied: readonly Vec3[]): WorldOpening[] {
  return openings.filter((o) => !occupied.some((p) => Math.hypot(p[0] - o.center[0], p[2] - o.center[2]) <= o.radius));
}

/** The top opening for Head through hole: nearest the click; else the first free one; else nearest the character. */
export function pickTopOpening(
  openings: readonly WorldOpening[], opts: { at?: Vec3 | null; occupied?: readonly Vec3[]; character?: Vec3 | null },
): WorldOpening | null {
  const tops = openings.filter((o) => o.face === 'top');
  if (tops.length === 0) return null;
  if (opts.at) return byDistance(tops, opts.at)[0] ?? null;
  const free = freeOpenings(tops, opts.occupied ?? []);
  if (free.length > 0) return byDistance(free, opts.character)[0] ?? null;
  return byDistance(tops, opts.character)[0] ?? null;
}

export interface HeadThroughHoleInput {
  cast: CastRay;
  bounds: Bounds;
  /** World openings of the target (only top ones are used). */
  openings: readonly WorldOpening[];
  /** Hollow metadata in world heights (the floor used when the ray finds nothing). */
  hollow?: { rimY: number; floorY: number } | null | undefined;
  /** The clicked point (context menu). */
  at?: Vec3 | null | undefined;
  /** Attach points (world) of other characters already in this target. */
  occupied?: readonly Vec3[] | undefined;
  /** The character's floor position (world) and standing height (m). */
  character: { position: Vec3; height: number };
  /** A pose forced by the user (otherwise chosen by height). */
  pose?: HeadPose | null | undefined;
  /** QR1: head top above the seat point per pose, measured on the posed clips (else the HEAD_TOP_RATIO estimates). */
  heights?: Partial<Record<HeadPose, number>> | null | undefined;
  /** Follow-up #44: head and pelvis relative to the seat point per pose, measured (else the HEAD_LAYOUT_RATIO estimates). */
  layouts?: Partial<Record<HeadPose, HeadLayout>> | null | undefined;
  front?: Vec3 | null | undefined;
  camera?: Vec3 | null | undefined;
}

export interface HeadThroughHole extends HeadChoice {
  /** The attach frame in world: on the inner floor, under the hole's center. */
  frame: AutoFrame;
  opening: WorldOpening;
  /** Follow-up #44: the Placement offset [left, forward] (m) that brings the head over the hole's center. */
  shift: [number, number];
}

/**
 * Follow-up #44: the poses whose body fits the target with the head centered under the hole (the pelvis at least
 * FIT_MARGIN inside the target's outline). A forced pose is kept; when none fits, all of them are (as before).
 */
function fittingPoses(input: HeadThroughHoleInput, layouts: Record<HeadPose, HeadLayout>, point: Vec3, forward: Vec3): HeadPose[] {
  if (input.pose) return [input.pose];
  const left: Vec3 = [forward[2], 0, -forward[0]];
  const { min, max } = input.bounds;
  const fits = HEAD_POSES.filter((pose) => {
    const { head, pelvis } = layouts[pose];
    const l = pelvis[0] - head[0];
    const f = pelvis[1] - head[1];
    const x = point[0] + left[0] * l + forward[0] * f;
    const z = point[2] + left[2] * l + forward[2] * f;
    return x >= min[0] + FIT_MARGIN && x <= max[0] - FIT_MARGIN && z >= min[2] + FIT_MARGIN && z <= max[2] - FIT_MARGIN;
  });
  return fits.length > 0 ? fits : [...HEAD_POSES];
}

/** Head through hole: the frame under the chosen top hole, the pose, the Up offset and the head-centering shift. */
export function headThroughHole(input: HeadThroughHoleInput): HeadThroughHole | null {
  const opening = pickTopOpening(input.openings, { at: input.at, occupied: input.occupied, character: input.character.position });
  if (!opening) return null;
  const [x, top, z] = opening.center;
  const hit = innerFloorHit(input.cast, input.bounds, x, z);
  let floorY: number | null = hit && hit !== 'closed' ? hit.point[1] : null;
  if (floorY === null && input.hollow) floorY = input.hollow.floorY;
  if (floorY === null) return null;
  const point: Vec3 = [x, floorY, z];
  const toCamera: Vec3 | null = input.camera ? [input.camera[0] - x, 0, input.camera[2] - z] : null;
  const forward = defaultFacing({ up: [0, 1, 0], front: input.front ?? null, toCamera });
  const heights = { ...headHeights(input.character.height), ...(input.heights ?? {}) };
  const layouts = { ...headLayouts(input.character.height), ...(input.layouts ?? {}) };
  const poses = fittingPoses(input, layouts, point, forward);
  const choice = chooseHeadPose(Object.fromEntries(poses.map((p) => [p, heights[p]])), top - floorY);
  const head = layouts[choice.pose].head;
  return { ...choice, shift: [r4(-head[0]), r4(-head[1])], opening, frame: { position: round(point), normal: [0, 1, 0], forward: round(forward) } };
}

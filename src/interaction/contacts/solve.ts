// Fix clipping, one frame of one character (SPEC §41, CLIP1): the smallest correction that removes each penetration,
// in order — (1) soft contact: shallow overlaps a soft region takes are left to FLESH1's dent (scan.ts marks them
// `absorbed`); (2) limbs: hands, feet, forearms and shins go to the surface by two-bone IK, elbows, knees and upper
// arms swing at the shoulder or hip; (3) spine and head: torso overlaps bend spine_01…03 a few degrees, head overlaps
// the neck, and the head turns back so the gaze stays; (4) whole body: hips, glutes, thighs and anything too deep for
// the steps before lift or shift the pelvis along the contact normals. Between two bodies the lighter part moves (a
// hand before a torso, a torso before the whole body); equal parts split the move, and a body never moves for one
// resting on it. Corrections are capped (10 cm root, 25° per joint, a few degrees per spine joint); what the caps or
// the rules leave is listed with a reason. Pure apart from three.js math (limbIk.ts).
import { Quaternion } from 'three';
import { type ChainPose, chainOffsets, type Constraint, localOffset, type Quat, quatOfRotVec, resolveDelta, rotVecOf, swing, swingOffset } from './limbIk.ts';
import type { CorrectionKind, Vec3 } from './proxies.ts';
import type { Hit } from './scan.ts';
import { axisPoint } from './shapes.ts';

/** Largest root move (m) and the largest spine and neck bends per joint (SPEC §41: "a few degrees"). */
export const MAX_ROOT = 0.1;
export const SPINE_MAX = (8 * Math.PI) / 180;
export const NECK_MAX = (12 * Math.PI) / 180;
/** Torso and head overlaps deeper than this move the whole body instead of bending (m at height 1). */
export const DEEP = 0.06;
/** Overlaps deeper than this are two bodies keyed into each other: reported, never forced (m at height 1). */
export const CONTRADICTORY = 0.3;

export interface PoseSnapshot {
  /** World positions of the bones the solver uses. */
  joints: Record<string, Vec3>;
  /** World rotations of those bones and of their parents. */
  world: Record<string, Quat>;
  parentWorld: Record<string, Quat>;
  /** Height factor. */
  scale: number;
}

export interface FrameCorrection {
  /** Pelvis move (world, m). */
  root: Vec3;
  /** Rotation offsets (rotation vectors, radians) in each bone's parent space. */
  bones: Record<string, Vec3>;
}

export interface Unresolved {
  hit: Hit;
  reason: string;
}

export interface FrameSolve {
  correction: FrameCorrection;
  unresolved: Unresolved[];
}

/** Bones whose pose the solver reads (positions, rotations and parent rotations). */
export const SOLVER_BONES: readonly string[] = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
  'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r',
];

const CHAINS: Record<'arm_l' | 'arm_r' | 'leg_l' | 'leg_r', [string, string, string]> = {
  arm_l: ['upperarm_l', 'lowerarm_l', 'hand_l'],
  arm_r: ['upperarm_r', 'lowerarm_r', 'hand_r'],
  leg_l: ['thigh_l', 'calf_l', 'foot_l'],
  leg_r: ['thigh_r', 'calf_r', 'foot_r'],
};

const rank = (k: CorrectionKind | undefined): number => (k === undefined ? 3 : k === 'root' ? 2 : k === 'spine' || k === 'head' ? 1 : 0);

/** How much of a hit's depth this side fixes: the lighter part moves, equal parts share. */
export function fixFactor(hit: Hit): number {
  if (hit.other.kind !== 'character' && hit.other.kind !== 'self') return 1;
  const mine = rank(hit.correction);
  const theirs = rank(hit.other.correction);
  if (mine < theirs) return 1;
  if (mine > theirs) return 0;
  return hit.share;
}

const len = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scaled = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const deepest = (hits: readonly Hit[]): Hit | undefined => hits.reduce<Hit | undefined>((b, h) => (!b || h.depth > b.depth ? h : b), undefined);
const cm = (m: number): number => Math.max(1, Math.round(m * 100));

function constraints(hits: readonly Hit[]): Constraint[] {
  return hits.map((h) => ({ normal: h.normal, depth: h.depth * fixFactor(h) })).filter((c) => c.depth > 1e-5);
}

function addBone(out: Record<string, Vec3>, bone: string, v: Vec3): void {
  if (len(v) < 1e-7) return;
  const old = out[bone];
  out[bone] = old ? add(old, v) : v;
}

/** Spreads a world rotation over several joints (each a share, in its own parent space), capped per joint. */
function spread(out: Record<string, Vec3>, pose: PoseSnapshot, bones: readonly string[], world: Quaternion, max: number): boolean {
  const total = rotVecOf(world);
  const share = scaled(total, 1 / bones.length);
  const part = quatOfRotVec(share, new Quaternion());
  let capped = false;
  for (const bone of bones) {
    const parent = pose.parentWorld[bone];
    if (!parent) continue;
    const local = localOffset(part, parent);
    const angle = len(local);
    if (angle > max) capped = true;
    addBone(out, bone, angle > max ? scaled(local, max / angle) : local);
  }
  return capped;
}

/** The pose of a limb chain, or null when a bone is missing. */
function chainPose(pose: PoseSnapshot, chain: [string, string, string]): ChainPose | null {
  const [u, m, e] = chain;
  const upper = pose.joints[u];
  const middle = pose.joints[m];
  const end = pose.joints[e];
  const upperParent = pose.parentWorld[u];
  const upperWorld = pose.world[u];
  if (!upper || !middle || !end || !upperParent || !upperWorld) return null;
  return { upper, middle, end, upperParent, upperWorld };
}

function solveLimb(kind: keyof typeof CHAINS, hits: readonly Hit[], pose: PoseSnapshot, out: FrameCorrection, unresolved: Unresolved[]): void {
  const chain = CHAINS[kind];
  const cp = chainPose(pose, chain);
  const worst = deepest(hits);
  const cs = constraints(hits);
  if (!worst || cs.length === 0) return;
  if (!cp) {
    unresolved.push({ hit: worst, reason: 'the limb is missing bones' });
    return;
  }
  const delta = resolveDelta(cs);
  const endHit = worst.region === 'hand' || worst.region === 'foot' || ((worst.region === 'forearm' || worst.region === 'shin') && worst.along > 0.25);
  if (endHit) {
    const r = chainOffsets(cp, add(cp.end, scaled(delta, 1 + 0.004 / Math.max(1e-6, len(delta)))));
    addBone(out.bones, chain[0], r.upper);
    addBone(out.bones, chain[1], r.lower);
    if (r.capped) unresolved.push({ hit: worst, reason: `the ${worst.part} needs more than 25° at a joint` });
    return;
  }
  // Elbow, knee or upper arm: swing the whole limb at the shoulder or hip.
  const pivot = cp.upper;
  const point = axisPoint(worst.axis, worst.along);
  const r = swingOffset(pivot, point, delta, cp.upperParent);
  addBone(out.bones, chain[0], r.offset);
  if (r.capped) unresolved.push({ hit: worst, reason: `the ${worst.part} needs more than 25° at the ${kind.startsWith('arm') ? 'shoulder' : 'hip'}` });
}

/** Bends spine_01…03 (torso) or the neck (head) away from the contacts; false when it is too deep to bend. */
function solveBend(kind: 'spine' | 'head', hits: readonly Hit[], pose: PoseSnapshot, out: FrameCorrection, unresolved: Unresolved[]): boolean {
  const worst = deepest(hits);
  const cs = constraints(hits);
  if (!worst || cs.length === 0) return true;
  if (worst.depth * fixFactor(worst) > DEEP * pose.scale) return false;
  const delta = resolveDelta(cs);
  const pivotBone = kind === 'spine' ? 'spine_01' : 'neck_01';
  const pivot = pose.joints[pivotBone];
  if (!pivot) {
    unresolved.push({ hit: worst, reason: 'the spine is missing bones' });
    return true;
  }
  const point = axisPoint(worst.axis, worst.along);
  const q = swing(pivot, point, add(point, delta));
  const bones = kind === 'spine' ? ['spine_01', 'spine_02', 'spine_03'] : ['neck_01'];
  const capped = spread(out.bones, pose, bones, q, kind === 'spine' ? SPINE_MAX : NECK_MAX);
  // Keep the gaze: the head turns back by what the bend turned it.
  const keep = kind === 'spine' ? 'neck_01' : 'head';
  const parent = pose.parentWorld[keep];
  if (parent) addBone(out.bones, keep, localOffset(q.clone().invert(), parent));
  if (capped) unresolved.push({ hit: worst, reason: `bending the ${kind === 'spine' ? 'spine' : 'neck'} a few degrees is not enough` });
  return true;
}

/** One frame's correction for one character from its hits (scan.ts) and pose. */
export function solveFrame(hits: readonly Hit[], pose: PoseSnapshot): FrameSolve {
  const out: FrameCorrection = { root: [0, 0, 0], bones: {} };
  const unresolved: Unresolved[] = [];
  const groups = new Map<CorrectionKind, Hit[]>();
  const rootHits: Hit[] = [];
  for (const hit of hits) {
    if (hit.absorbed || fixFactor(hit) <= 0) continue;
    if (hit.depth > CONTRADICTORY * pose.scale) {
      unresolved.push({ hit, reason: `${cm(hit.depth)} cm deep: the animation keys them into each other` });
      continue;
    }
    const list = groups.get(hit.correction) ?? [];
    list.push(hit);
    groups.set(hit.correction, list);
  }
  for (const kind of ['arm_l', 'arm_r', 'leg_l', 'leg_r'] as const) {
    const list = groups.get(kind);
    if (list) solveLimb(kind, list, pose, out, unresolved);
  }
  for (const kind of ['spine', 'head'] as const) {
    const list = groups.get(kind);
    if (list && !solveBend(kind, list, pose, out, unresolved)) rootHits.push(...list);
  }
  rootHits.push(...(groups.get('root') ?? []));
  const own = rootHits.filter((h) => h.other.kind === 'self');
  for (const hit of own) unresolved.push({ hit, reason: 'into its own body: adjust the pose' });
  const cs = constraints(rootHits.filter((h) => h.other.kind !== 'self'));
  if (cs.length > 0) {
    const delta = resolveDelta(cs);
    const l = len(delta);
    const cap = MAX_ROOT;
    out.root = l > cap ? scaled(delta, cap / l) : delta;
    if (l > cap) {
      const worst = deepest(rootHits);
      if (worst) unresolved.push({ hit: worst, reason: `needs a ${cm(l)} cm move (the limit is 10 cm)` });
    }
  }
  return { correction: out, unresolved };
}

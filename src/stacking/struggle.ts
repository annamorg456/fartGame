// Squished bottom (SPEC §29.7, S3): with 3+ characters on top, the base struggles with its arms and head (toggle,
// on by default). The struggle is procedural and deterministic (seeded noise of scene time, in the rest-global axes of
// the authored poses: X = the character's left, Y = up, Z = forward), on the arms and head only: no spine, pelvis, leg
// or neck bone moves, so every anchor (belly, chest, back, lap, shoulders on the neck) stays put and the pile does not
// move. The weight follows the characters on top, counting a hopping one by how far it has come, so the struggle fades
// in as the third one lands. FLESH1's contact press of a body on top grows with the weight it carries. Pure.
// Pose review (follow-up #45): the flailing stays inside the joints' ranges. The forearms only flex (about the elbow's
// own hinge, plus a little roll), never past straight; the upper arms swing outward rather than into the trunk; and on
// a lying base the swings that would drive an arm or a hand into the floor go the other way (toward the ceiling).
import type { SceneDoc } from '../document/types.ts';
import type { AttachGraph } from '../interaction/attachment/model.ts';
import { onWeight, stackStateAt } from './events.ts';
import { hash01 } from '../particles/hash.ts';
import { characterBelow } from './solver.ts';
import { noise1 } from './sway.ts';

type Id = string;
type Euler3 = [number, number, number];

/** Characters on top (anywhere above) from which the base struggles. */
export const STRUGGLE_MIN_ABOVE = 3;

/**
 * Bones and their swing per axis (degrees, rest-global X/Y/Z). Arms flail forward, back and outward, forearms bend
 * (lowerarm: [flexion, roll, unused]), hands flap, the head shakes and tips. `neck_01` is left alone: the shoulders
 * anchor rides it.
 */
const STRUGGLE_BONES: ReadonlyArray<{ bone: string; amp: Euler3; freq: number }> = [
  { bone: 'upperarm_l', amp: [30, 10, 28], freq: 1.9 },
  { bone: 'upperarm_r', amp: [30, 10, 28], freq: 2.1 },
  { bone: 'lowerarm_l', amp: [28, 8, 0], freq: 2.4 },
  { bone: 'lowerarm_r', amp: [28, 8, 0], freq: 2.2 },
  { bone: 'hand_l', amp: [20, 10, 18], freq: 2.8 },
  { bone: 'hand_r', amp: [20, 10, 18], freq: 3.0 },
  { bone: 'head', amp: [10, 24, 8], freq: 1.6 },
];

/**
 * The left elbow's hinge (the forearm's rest local X) and the forearm's rest direction (its roll axis) in the
 * rest-global axes of the ss-humanoid skeleton (both bodies within a few degrees); the right arm mirrors them. The
 * forearm flexes positively about the hinge.
 */
const ELBOW_HINGE_L: Euler3 = [-0.742, -0.667, 0.048];
const FOREARM_L: Euler3 = [0.51, -0.524, 0.681];
/** Share of an upper arm's outward swing that may go inward (toward the trunk) instead. */
const INWARD_SHARE = 0.2;

type Quat = [number, number, number, number];
const unit = (v: Euler3): Euler3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const axisAngle = (axis: Euler3, deg: number): Quat => {
  const [x, y, z] = unit(axis);
  const h = (deg * Math.PI) / 360;
  const s = Math.sin(h);
  return [x * s, y * s, z * s, Math.cos(h)];
};
const mulQ = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/** XYZ Euler degrees (three.js order: R = Rx · Ry · Rz) of a unit quaternion. */
function eulerXYZ([x, y, z, w]: Quat): Euler3 {
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - w * z);
  const m13 = 2 * (x * z + w * y);
  const m23 = 2 * (y * z - w * x);
  const m33 = 1 - 2 * (x * x + y * y);
  const d = 180 / Math.PI;
  return [Math.atan2(-m23, m33) * d, Math.asin(Math.min(1, Math.max(-1, m13))) * d, Math.atan2(-m12, m11) * d];
}

/** A forearm's struggle: flexion only (0 to amp, never past the pose's own elbow) about its hinge, then a small roll. */
export function forearmStruggle(side: 'l' | 'r', flexDeg: number, rollDeg: number): Euler3 {
  const mirror = (v: Euler3): Euler3 => (side === 'l' ? v : [v[0], -v[1], -v[2]]);
  const roll: Euler3 = side === 'l' ? FOREARM_L : [-FOREARM_L[0], FOREARM_L[1], FOREARM_L[2]];
  return eulerXYZ(mulQ(axisAngle(mirror(ELBOW_HINGE_L), flexDeg), axisAngle(roll, rollDeg)));
}

/**
 * How the struggle is shaped on a base posture: shares of each swing, and for the forward/back swings (X) of the upper
 * arm and the hand the one way they may go (-1 forward only, +1 back only, 0 both). + X swings an arm or a hand back.
 */
interface Shape { forearm: number; armX: number; armSign: -1 | 0 | 1; armY: number; armZ: number; handX: number; handSign: -1 | 0 | 1; hand: number }
const SHAPES: Readonly<Record<string, Shape>> = {
  // Face up, forward is toward the ceiling.
  lie_back: { forearm: 1, armX: 1, armSign: -1, armY: 0.5, armZ: 1, handX: 1, handSign: -1, hand: 1 },
  // Face down, an arm can lie along the body or above the head: only the swing along the floor (Z) is safe, and the
  // hands lie flat on it.
  lie_front: { forearm: 0.3, armX: 0, armSign: 0, armY: 0.3, armZ: 0.5, handX: 0, handSign: 0, hand: 0.3 },
  // On the side, one arm is under the body: everything small.
  lie_side: { forearm: 0.5, armX: 0.4, armSign: 0, armY: 0.4, armZ: 0.4, handX: 0.4, handSign: 0, hand: 0.4 },
  // Seated or kneeling, the hands rest on the lap: a small flex and turn keep them out of the belly.
  sit: { forearm: 0.4, armX: 1, armSign: 0, armY: 0.4, armZ: 1, handX: 1, handSign: 0, hand: 1 },
  kneel: { forearm: 0.4, armX: 1, armSign: 0, armY: 0.4, armZ: 1, handX: 1, handSign: 0, hand: 1 },
};
const FREE: Shape = { forearm: 1, armX: 1, armSign: 0, armY: 1, armZ: 1, handX: 1, handSign: 0, hand: 1 };
const oneWay = (n: number, sign: -1 | 0 | 1): number => (sign === 0 ? n : sign * Math.abs(n));

/** Bones the struggle moves (tests check the pile's anchor bones are not among them). */
export const STRUGGLE_BONE_NAMES: readonly string[] = STRUGGLE_BONES.map((b) => b.bone);

/** Sum of `weightOf` over every character resting on `id`, directly or through others (loops never stored). */
export function weightAbove(graph: AttachGraph, id: Id, weightOf: (id: Id) => number = () => 1): number {
  let total = 0;
  for (const other of Object.keys(graph.entities)) {
    if (other === id || graph.entities[other]?.kind !== 'character') continue;
    let below = characterBelow(graph, other);
    for (let i = 0; i < 16 && below; i++) {
      if (below === id) {
        total += Math.min(1, Math.max(0, weightOf(other)));
        break;
      }
      below = characterBelow(graph, below);
    }
  }
  return total;
}

/** Struggle weight (0–1) for `above` characters on top: fades in between 2 and 3 on top, full from 3. */
export function struggleWeight(above: number, enabled = true): number {
  if (!enabled) return 0;
  const u = Math.min(1, Math.max(0, above - (STRUGGLE_MIN_ABOVE - 1)));
  return u * u * (3 - 2 * u);
}

/**
 * Per-bone Euler degrees of the struggle at scene time t (empty at weight 0). `posture` is the base pose's posture
 * (its clip's: lie_back, lie_front, lie_side, sit, stand and so on): on a lying base the arms and hands swing away from
 * the floor.
 */
export function struggleRotations(t: number, seed: number, weight: number, posture?: string): Array<[string, Euler3]> {
  if (!(weight > 0)) return [];
  const w = Math.min(1, weight);
  const shape = (posture && SHAPES[posture]) || FREE;
  return STRUGGLE_BONES.map(({ bone, amp, freq }, i): [string, Euler3] => {
    const f = freq * (0.9 + 0.2 * hash01(seed, i, 3));
    const n = (axis: number): number => noise1(seed + i * 131, t * f + axis * 17.3, axis + 1);
    const side = bone.endsWith('_l') ? 'l' : 'r';
    if (bone.startsWith('lowerarm')) {
      return [bone, forearmStruggle(side, amp[0] * shape.forearm * w * (0.5 + 0.5 * n(0)), amp[1] * shape.forearm * w * n(1))];
    }
    if (bone.startsWith('upperarm')) {
      // + Z lifts the left arm out (- Z the right): mostly outward, a little inward (toward the trunk).
      const z = shape.armZ * ((1 + INWARD_SHARE) * (1 + n(2)) / 2 - INWARD_SHARE) * (side === 'l' ? 1 : -1);
      return [bone, [amp[0] * shape.armX * oneWay(n(0), shape.armSign) * w, amp[1] * shape.armY * n(1) * w, amp[2] * z * w]];
    }
    if (bone.startsWith('hand')) {
      return [bone, [amp[0] * shape.handX * oneWay(n(0), shape.handSign) * w, amp[1] * shape.hand * n(1) * w, amp[2] * shape.hand * n(2) * w]];
    }
    return [bone, [amp[0] * w * n(0), amp[1] * w * n(1), amp[2] * w * n(2)]];
  });
}

/** FLESH1 press (extra contact radius, m) of a body on top that carries `carried` characters, itself included. */
export function squishBias(carried: number): number {
  return Math.min(0.04, 0.015 + 0.007 * Math.max(0, carried - 1));
}

/**
 * The struggle weight of character `id` in the scene at t (the evaluated document): a stack base (not resting on a
 * character) with its toggle on, by the characters on top (a hopping one counts by how far it has come).
 */
export function struggleAt(scene: Pick<SceneDoc, 'entities' | 'timeline'>, id: Id, t: number): number {
  const e = scene.entities[id];
  if (e?.kind !== 'character' || e.stackStruggle === false || characterBelow(scene, id) !== null) return 0;
  const above = weightAbove(scene, id, (other) => onWeight(stackStateAt(scene.timeline.tracks[other]?.stackEvents, t)));
  return struggleWeight(above);
}

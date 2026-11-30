// The safety net under the poses of scenes and sessions (the user, 2026-11-30: "fix ALL the noclip"): blends, reactions and
// transitions are in no recording, so after each pose the limbs are put right where they went wrong, by bending the limb
// (engine/character.ts):
//   feet     up onto the floor; astride whoever lies under them instead of in them
//   arms     of one who lies: slid along what they lie on, out from under the other's legs; else turned out of the other
//   hands    out of the other's trunk and limbs; over the table tops
// Small corrections; what is further is a pose to mend (tools/contactCheck.mjs finds it). Uses the capsules of
// engine/press.ts. No React.
import { Quaternion, Vector3 } from 'three';
import type { LeanCharacter } from './character.ts';
import type { LimbId } from './limbs.ts';
import type { BodyContact, Capsule } from './bodyContact.ts';
import { bendTwoBone, type LimbPose } from './twoBone.ts';

type Seg = Pick<Capsule, 'a' | 'b' | 'ra' | 'rb'>;
type Part = Capsule['part'];

/** The furthest a hand is moved, and a foot (m); under LEAST nothing is done. */
const HAND_MOST = 0.27;
const HAND_STEP = 0.03;
const FOOT_MOST = 0.5;
const LEAST = 0.004;
/** The flesh takes this much of a press (m): the net leaves it. */
const PRESS = 0.016;
/** And this much of a hand that holds (m). */
const HELD = 0.007;
/** The furthest an arm is turned out of the way (radians): away from its own body, and in towards it. */
/** A trunk on its back is wider low down than its capsules: feet beside it keep this much more. */
const BESIDE = 0.035;
const OUT_MOST = 0.75;
const IN_MOST = 0.3;
const LIFT_MOST = 0.5;
/** One whose hips are this high stands (m). */
const STANDS = 0.7;
/** A body this far in or over the floor is put on it (m: less is how its knees are measured). */
const SUNK = 0.025;
const TURN = 0.035;

/**
 * What arms must not be in (the house's own, measured on the baked rooms): rect (x0, z0, x1, z1), from height y0 to y1. The
 * kitchen's table, stove, counters and island; the game room's and the bedroom's desks.
 */
export const SOLIDS: ReadonlyArray<{ rect: readonly [number, number, number, number]; y0: number; y1: number }> = [
  { rect: [-2.09, -4.39, -1.21, -2.61], y0: 0.7, y1: 0.75 }, { rect: [3.16, -3.99, 3.86, -2.61], y0: 0.71, y1: 0.75 }, { rect: [0.24, 4.61, 1.3, 5.24], y0: 0.75, y1: 0.8 },
  { rect: [-7.04, -5.29, -6.44, -4.64], y0: 0, y1: 0.9 }, { rect: [-6.44, -5.29, -4.01, -4.65], y0: 0, y1: 0.92 }, { rect: [-6.1, -3.64, -4.3, -2.72], y0: 0, y1: 0.92 },
];

const TRUNK: ReadonlySet<Part> = new Set<Part>(['chest', 'belly', 'hips', 'thigh', 'neck', 'shoulders']);
const BODY: ReadonlySet<Part> = new Set<Part>(['chest', 'belly', 'hips', 'shoulders']);
const UNDER: ReadonlySet<Part> = new Set<Part>(['chest', 'belly', 'hips', 'neck', 'shoulders', 'upperarm', 'head']);
const ANY: ReadonlySet<Part> = new Set<Part>(['chest', 'belly', 'hips', 'thigh', 'shin', 'neck', 'shoulders']);
const LEGS: ReadonlySet<Part> = new Set<Part>(['thigh', 'shin', 'foot', 'hips']);

const ab = new Vector3();
const at = new Vector3();
const away = new Vector3();

/** How far `p` (a ball of radius r) is inside a capsule, and the way out; 0 when it is not. */
export function inCapsule(p: Vector3, r: number, c: Seg, out: Vector3): number {
  ab.copy(c.b).sub(c.a);
  const h = Math.max(0, Math.min(1, at.copy(p).sub(c.a).dot(ab) / Math.max(1e-6, ab.lengthSq())));
  at.copy(c.a).addScaledVector(ab, h);
  out.copy(p).sub(at);
  const l = out.length();
  const d = c.ra + (c.rb - c.ra) * h + r - l;
  if (d <= 0) return 0;
  if (l < 1e-4) out.set(0, 1, 0);
  else out.multiplyScalar(1 / l);
  return d;
}

/** The deepest of some balls in some capsules (a trunk `wide` wider than its capsules: one on its back or front is, low down). */
export function deepest(balls: ReadonlyArray<{ p: Vector3; r: number }>, caps: ReadonlyArray<Capsule>, parts: ReadonlySet<Part>, wide = 0): number {
  let best = 0;
  for (const c of caps) {
    if (!parts.has(c.part)) continue;
    const more = wide && BODY.has(c.part) ? wide : 0;
    for (const b of balls) best = Math.max(best, inCapsule(b.p, b.r + more, c, away));
  }
  return best;
}

/** The way a body lies or leans back (hips to neck, level), and whether it lies; null when it is upright. */
export function lying(c: BodyContact, out: Vector3): { along: Vector3; flat: boolean } | null {
  const hips = c.capsules.find((k) => k.part === 'hips');
  const neck = c.capsules.find((k) => k.part === 'neck');
  if (!hips || !neck) return null;
  out.copy(neck.a).sub(at.copy(hips.a).add(hips.b).multiplyScalar(0.5));
  const flat = Math.abs(out.y) < out.length() * 0.45;
  out.y = 0;
  return out.length() > 0.15 ? { along: out.normalize(), flat } : null;
}

const FEET: readonly LimbId[] = ['leg_l', 'leg_r'];
const ARMS: readonly LimbId[] = ['arm_l', 'arm_r'];

/** The feet on the floor (its height under them), by their soles. */
function feetUp(c: LeanCharacter, floor: number): void {
  for (const limb of FEET) {
    let low = 9;
    for (const s of c.contact?.soles ?? []) if (s.side === limb.slice(-1)) low = Math.min(low, s.at.y);
    const up = floor - low;
    if (up < LEAST || up > FOOT_MOST) continue;
    const goal = c.limbs.end(limb);
    if (goal) c.limbs.bend(limb, goal.setY(goal.y + up));
  }
}

const balls = (seg: Capsule | null, at: readonly number[], k = 0.9): Array<{ p: Vector3; r: number }> => (seg ? at.map((f) => ({ p: seg.a.clone().lerp(seg.b, f), r: (seg.ra + (seg.rb - seg.ra) * f) * k })) : []);

/**
 * A girl's legs beside the one who lies under her: feet and shins out of his trunk, his head and his shoulders, each on its
 * own leg's side, the knee with them (a squat's and a kneel's shins went through his shoulders).
 */
function legsOut(c: LeanCharacter, other: LeanCharacter, along: Vector3): void {
  const caps = other.contact!.capsules;
  const side = new Vector3(along.z, 0, -along.x);
  const hips = caps.find((k) => k.part === 'hips')!;
  const mid = hips.a.clone().add(hips.b).multiplyScalar(0.5);
  for (const limb of FEET) {
    const pose = c.limbs.pose(limb);
    const shin = c.limbs.capsule(limb, 'shin');
    const foot = balls(c.limbs.capsule(limb, 'foot'), [0, 0.5, 1]);
    if (!pose || !shin || !foot.length) continue;
    const own = (p: LimbPose): Array<{ p: Vector3; r: number }> => [
      ...[0.2, 0.4, 0.6, 0.8, 1].map((f) => ({ p: p.mid.clone().lerp(p.end, f), r: (shin.ra + (shin.rb - shin.ra) * f) * 0.74 })),
      ...foot.map((b) => ({ p: b.p.clone().add(p.end).sub(pose.end), r: b.r })),
    ];
    const now = deepest(own(pose), caps, UNDER, BESIDE);
    if (now <= PRESS) continue;
    const s = pose.root.clone().sub(mid).dot(side) >= 0 ? 1 : -1;
    const goal = (far: number): Vector3 => pose.end.clone().addScaledVector(side, s * far);
    const pole = (far: number): Vector3 => side.clone().multiplyScalar(s * far * 0.8);
    const at = (far: number): number => {
      const to = bendTwoBone(pose, goal(far), pole(far));
      return to ? deepest(own(to), caps, UNDER, BESIDE) : 9;
    };
    let best = 0;
    let depth = now;
    for (let far = 0.02; far <= FOOT_MOST; far += 0.02) {
      const d = at(far);
      if (d < depth - 0.002) {
        depth = d;
        best = far;
      }
      if (d <= PRESS) break;
    }
    if (best && depth <= PRESS) best = tighten(best, 0.02, (x) => at(x) <= PRESS);
    if (best) c.limbs.bend(limb, goal(best), pole(best));
  }
}

const WAYS: readonly Vector3[] = [
  new Vector3(0, 1, 0), ...Array.from({ length: 8 }, (_, i) => new Vector3(Math.cos((i * Math.PI) / 4), 0, Math.sin((i * Math.PI) / 4))),
];
/** The way each arm went last (kept while it is as good: no hopping between ways). */
const lastWay = new WeakMap<LeanCharacter, Partial<Record<LimbId, number>>>();

/** The smallest step in 1/8 of `step` up to `far` that still clears. */
function tighten(far: number, step: number, clear: (f: number) => boolean): number {
  let lo = Math.max(0, far - step);
  let hi = far;
  for (let i = 0; i < 3; i++) {
    const m = (lo + hi) / 2;
    if (clear(m)) hi = m;
    else lo = m;
  }
  return hi;
}

/** The hands (and the forearms with them) out of the other's body: the nearest place that is clear. */
function handsOut(c: LeanCharacter, other: LeanCharacter): void {
  const caps = other.contact?.capsules;
  if (!caps) return;
  // (A trunk lying down is wider low down than its capsules.)
  const wide = lying(other.contact!, new Vector3())?.flat ? 0.02 : 0;
  const memory = lastWay.get(c) ?? {};
  lastWay.set(c, memory);
  for (const limb of ARMS) {
    const pose = c.limbs.pose(limb);
    const hand = c.limbs.capsule(limb, 'hand');
    const fore = c.limbs.capsule(limb, 'forearm');
    if (!pose || !hand || !fore) continue;
    const palm = [...balls(hand, [0.2, 0.9], 0.8), ...balls(c.limbs.capsule(limb, 'fingers'), [0.5, 1], 0.8)];
    const own = (p: LimbPose): Array<{ p: Vector3; r: number }> => [
      ...palm.map((b) => ({ p: b.p.clone().add(p.end).sub(pose.end), r: b.r })),
      ...[0.3, 0.65].map((f) => ({ p: p.mid.clone().lerp(p.end, f), r: (fore.ra + (fore.rb - fore.ra) * f) * 0.9 })),
    ];
    const now = deepest(own(pose), caps, ANY, wide);
    if (now <= HELD + LEAST) {
      delete memory[limb];
      continue;
    }
    const at = (way: Vector3, far: number): number => {
      const to = bendTwoBone(pose, pose.end.clone().addScaledVector(way, far));
      return to ? deepest(own(to), caps, ANY, wide) : 9;
    };
    let best: { way: number; far: number; d: number } | null = null;
    const order = memory[limb] === undefined ? WAYS.map((_, i) => i) : [memory[limb]!, ...WAYS.map((_, i) => i).filter((i) => i !== memory[limb])];
    search: for (let far = HAND_STEP; far <= HAND_MOST; far += HAND_STEP) for (const way of order) {
      const d = at(WAYS[way]!, far);
      if (!best || d < best.d - 0.003) best = { way, far, d };
      if (d <= HELD) {
        best = { way, far, d };
        break search;
      }
    }
    if (!best || best.d > now - LEAST) continue;
    memory[limb] = best.way;
    const way = WAYS[best.way]!;
    const far = best.d <= HELD ? tighten(best.far, HAND_STEP, (x) => at(way, x) <= HELD) : best.far;
    c.limbs.bend(limb, pose.end.clone().addScaledVector(way, far));
  }
}

const UP = new Vector3(0, 1, 0);

/** The arms of one who lies, slid along what they lie on out from under the other's legs (the smallest turn that clears). */
function slideArms(c: LeanCharacter, other: LeanCharacter, along: Vector3): void {
  const caps = other.contact?.capsules;
  if (!caps) return;
  const q = new Quaternion();
  for (const limb of ARMS) {
    const root = c.limbs.root(limb);
    if (!root) continue;
    const own = [...balls(c.limbs.capsule(limb, 'upperarm'), [0.45, 0.75, 1], 1), ...balls(c.limbs.capsule(limb, 'forearm'), [0.25, 0.5, 0.75, 1], 1), ...balls(c.limbs.capsule(limb, 'hand'), [0.8], 0.9)];
    if (!own.length) continue;
    const deep = (angle: number): number => {
      if (!angle) return deepest(own, caps, LEGS);
      q.setFromAxisAngle(UP, angle);
      return deepest(own.map((b) => ({ p: b.p.clone().sub(root).applyQuaternion(q).add(root), r: b.r })), caps, LEGS);
    };
    const now = deep(0);
    if (now <= HELD + LEAST) continue;
    // Away from his own body first: the turn that takes the elbow off the middle.
    const side = new Vector3(along.z, 0, -along.x);
    const s = Math.sign(own[2]!.p.clone().sub(root).dot(side)) || 1;
    const outTurn = new Vector3().copy(UP).cross(own[2]!.p.clone().sub(root)).dot(side) * s > 0 ? 1 : -1;
    let best = 0;
    let depth = now;
    for (let a = TURN; a <= OUT_MOST; a += TURN) {
      const d = deep(outTurn * a);
      if (d < depth - 0.002) {
        depth = d;
        best = outTurn * a;
      }
      if (d <= HELD) break;
    }
    if (depth > HELD) for (let a = TURN; a <= IN_MOST; a += TURN) {
      const d = deep(-outTurn * a);
      if (d < depth - 0.004) {
        depth = d;
        best = -outTurn * a;
      }
      if (d <= HELD) break;
    }
    if (best && depth <= HELD) best = Math.sign(best) * tighten(Math.abs(best), TURN, (x) => deep(Math.sign(best) * x) <= HELD);
    if (best) c.limbs.turn(limb, q.setFromAxisAngle(UP, best));
    if (depth <= HELD + LEAST) continue;
    // Nowhere to slide to (an arm laid over her legs): up onto them.
    const arm = [...balls(c.limbs.capsule(limb, 'upperarm'), [0.45, 0.75, 1], 1), ...balls(c.limbs.capsule(limb, 'forearm'), [0.25, 0.5, 0.75, 1], 1), ...balls(c.limbs.capsule(limb, 'hand'), [0.8], 0.8)];
    const way = arm[2]!.p.clone().sub(root).setY(0).normalize();
    const axis = new Vector3().crossVectors(way, UP).normalize();
    const lifted = (a: number): number => {
      q.setFromAxisAngle(axis, a);
      return deepest(arm.map((b) => ({ p: b.p.clone().sub(root).applyQuaternion(q).add(root), r: b.r })), caps, LEGS);
    };
    let up = 0;
    for (let a = TURN; a <= LIFT_MOST; a += TURN) {
      const d = lifted(a);
      if (d >= depth - 0.002) continue;
      depth = d;
      up = a;
      if (d <= HELD) break;
    }
    if (up) c.limbs.turn(limb, q.setFromAxisAngle(axis, up));
  }
}

/** The arms turned about the shoulder out of the other's legs and trunk (one who sits or stands). */
function armsOut(c: LeanCharacter, other: LeanCharacter): void {
  const caps = other.contact?.capsules;
  if (!caps) return;
  for (const limb of ARMS) {
    let best = 0;
    const push = new Vector3();
    for (const b of [...balls(c.limbs.capsule(limb, 'upperarm'), [0.5, 0.85], 0.8), ...balls(c.limbs.capsule(limb, 'forearm'), [0.5], 0.8)]) for (const k of caps) {
      if (!TRUNK.has(k.part) && k.part !== 'shin') continue;
      const d = inCapsule(b.p, b.r, k, away) - PRESS;
      if (d > best) {
        best = d;
        push.copy(away).multiplyScalar(d);
      }
    }
    if (best > LEAST * 2) c.limbs.swing(limb, push.length() > 0.12 ? push.setLength(0.12) : push);
  }
}

/** The way out of a solid for a ball: up onto it or out of its side, the shorter; null when it is not in it. */
export function outOfSolid(p: Vector3, r: number, s: (typeof SOLIDS)[number]): Vector3 | null {
  const [x0, z0, x1, z1] = s.rect;
  if (p.y - r >= s.y1 || p.y + r <= s.y0) return null;
  const sides: ReadonlyArray<readonly [number, number, number]> = [[p.x + r - x0, -1, 0], [x1 - (p.x - r), 1, 0], [p.z + r - z0, 0, -1], [z1 - (p.z - r), 0, 1]];
  if (sides.some(([d]) => d <= 0)) return null;
  const up = s.y1 - (p.y - r);
  const side = sides.reduce((a, b) => (b[0] < a[0] ? b : a));
  return up <= side[0] ? new Vector3(0, up, 0) : new Vector3(side[1] * side[0], 0, side[2] * side[0]);
}

/** Arms over the floor and out of the furniture's solids (the fingers, the hand, the wrist and along the forearm). */
function armsOver(c: LeanCharacter, floor: number | null): void {
  for (const limb of ARMS) {
    const hand = c.limbs.capsule(limb, 'hand');
    const fore = c.limbs.capsule(limb, 'forearm');
    const pose = c.limbs.pose(limb);
    if (!hand || !fore || !pose) continue;
    const out = (ends: ReadonlyArray<{ p: Vector3; r: number }>): Vector3 => {
      const move = new Vector3();
      for (const { p, r } of ends) {
        const low = floor === null ? 0 : floor - (p.y - r);
        if (low > move.y && low < 0.2) move.y = low;
        for (const s of SOLIDS) {
          const way = outOfSolid(p, r, s);
          if (way && way.length() < HAND_MOST && way.lengthSq() > move.lengthSq()) move.copy(way);
        }
      }
      return move;
    };
    // The elbow's end first (the hand stays), then the hand's.
    const elbow = out(balls(fore, [0, 0.3], 1.1));
    if (elbow.length() >= LEAST) {
      c.limbs.swing(limb, elbow.multiplyScalar(1.1));
      c.limbs.bend(limb, pose.end);
    }
    const end = out([...balls(c.limbs.capsule(limb, 'hand'), [0, 1], 0.8), ...balls(c.limbs.capsule(limb, 'forearm'), [0.6], 0.9), ...balls(c.limbs.capsule(limb, 'fingers'), [0.5, 1])]);
    if (end.length() >= LEAST) c.limbs.bend(limb, pose.end.add(end), end.clone().multiplyScalar(1.5));
  }
}

/** Free roam: one who is still (a seat, a stove, a table): feet on her floor, arms over and out of the furniture. */
export function catchStill(c: LeanCharacter, floor: number): void {
  // (Frozen, nothing has undone the last frame's.)
  c.limbs.undo();
  c.group.updateMatrixWorld(true);
  c.contact?.update();
  feetUp(c, floor);
  armsOver(c, floor);
}

/** One who stands on nothing (a pose made on longer legs): down onto the floor, body and all. */
function standDown(c: LeanCharacter, floor: number): void {
  const hips = c.contact?.capsules.find((k) => k.part === 'hips');
  if (!hips || hips.a.y - floor < STANDS) return;
  let low = 9;
  for (const s of c.contact!.soles) low = Math.min(low, s.at.y);
  const gap = low - floor;
  if (gap < LEAST * 2 || gap > 0.09) return;
  c.settle(-gap);
}

/**
 * One on his knees put on the floor by them, body and all: a kneel blended into a stand sinks or floats on the bodies the
 * kneel was not made for (the Sniff's get-up). As far as he kneels: not at all once his shins are up.
 */
export function ground(c: LeanCharacter, floor: number): void {
  if (!c.contact) return;
  c.group.updateMatrixWorld(true);
  c.contact.update();
  let low = 9;
  let kneels = 0;
  for (const k of c.contact.capsules) {
    if (k.part !== 'shin') continue;
    const w = Math.max(0, Math.min(1, (0.25 - (k.a.y - k.b.y)) / 0.25));
    kneels = Math.max(kneels, w);
    if (w > 0) for (const n of c.contact.knees) if (n.side === k.side) low = Math.min(low, n.at.y);
  }
  const d = low - floor;
  if (!kneels || (d > -SUNK && d < SUNK) || Math.abs(d) > 0.35) return;
  c.settle(-(d > 0 ? d - SUNK / 2 : d + SUNK / 2) * kneels);
}

/** Puts the limbs right after a scene's pose: him and the girls on him, on a floor at `floor` (null: no floor under them); `stand`: a girl who
 * stands on nothing is put down (not where a fit holds her to his face). */
export function catchLimbs(him: LeanCharacter | null, girls: readonly LeanCharacter[], floor: number | null, stand = false): void {
  const all = [...(him ? [him] : []), ...girls];
  for (const c of all) {
    c.group.updateMatrixWorld(true);
    c.contact?.update();
  }
  if (stand && floor !== null) for (const g of girls) standDown(g, floor);
  const along = new Vector3();
  if (him?.contact) for (const g of girls) {
    if (!g.contact) continue;
    const lies = lying(him.contact, along);
    if (lies) legsOut(g, him, along);
    if (lies?.flat) slideArms(him, g, along);
    else for (let i = 0; i < 2; i++) armsOut(him, g);
    handsOut(g, him);
    handsOut(him, g);
    armsOut(g, him);
  }
  for (const c of all) {
    if (floor !== null) feetUp(c, floor);
    armsOver(c, floor);
  }
}

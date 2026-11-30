// The safety net under the poses of scenes and sessions (the user, 2026-11-30: "fix ALL the noclip"): blends, reactions and
// transitions are in no recording, so after each pose the limbs are put right where they went wrong, by bending the limb
// (engine/character.ts):
//   feet     up onto the floor; astride whoever lies under them instead of in them
//   arms     of one who lies: slid along what they lie on, out from under the other's legs; else turned out of the other
//   hands    out of the other's trunk and limbs; over the table tops
// Small corrections; what is further is a pose to mend (tools/contactCheck.mjs finds it). Uses the capsules of
// engine/press.ts. No React.
import { Quaternion, Vector3 } from 'three';
import type { LeanCharacter, LimbId } from './character.ts';
import type { BodyContact, Capsule } from './press.ts';

type Seg = Pick<Capsule, 'a' | 'b' | 'ra' | 'rb'>;
type Part = Capsule['part'];

/** The furthest a hand is moved, and a foot (m); under LEAST nothing is done. */
const HAND_MOST = 0.16;
const FOOT_MOST = 0.5;
const LEAST = 0.004;
/** The flesh takes this much of a press (m): the net leaves it. */
const PRESS = 0.016;
/** The furthest an arm is turned out of the way (radians): away from its own body, and in towards it. */
const OUT_MOST = 0.75;
const IN_MOST = 0.3;
const TURN = 0.035;

/** Table tops a hand must not be in: their rect (x0, z0, x1, z1) and height. */
export const TABLE_TOPS: ReadonlyArray<{ rect: readonly [number, number, number, number]; y: number }> = [];

const TRUNK: ReadonlySet<Part> = new Set<Part>(['chest', 'belly', 'hips', 'thigh', 'neck', 'shoulders']);
const BODY: ReadonlySet<Part> = new Set<Part>(['chest', 'belly', 'hips', 'neck', 'shoulders']);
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

/** The deepest of some balls in some capsules. */
export function deepest(balls: ReadonlyArray<{ p: Vector3; r: number }>, caps: ReadonlyArray<Capsule>, parts: ReadonlySet<Part>): number {
  let best = 0;
  for (const c of caps) {
    if (!parts.has(c.part)) continue;
    for (const b of balls) best = Math.max(best, inCapsule(b.p, b.r, c, away));
  }
  return best;
}

/** The way a body lies (hips to neck) when it does; null when it is upright. */
export function lying(c: BodyContact, out: Vector3): Vector3 | null {
  const hips = c.capsules.find((k) => k.part === 'hips');
  const neck = c.capsules.find((k) => k.part === 'neck');
  if (!hips || !neck) return null;
  out.copy(neck.a).sub(at.copy(hips.a).add(hips.b).multiplyScalar(0.5));
  return Math.abs(out.y) < out.length() * 0.45 ? out.setY(0).normalize() : null;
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
    const goal = c.limbEnd(limb);
    if (goal) c.bendLimb(limb, goal.setY(goal.y + up));
  }
}

const balls = (seg: Capsule | null, at: readonly number[], k = 0.9): Array<{ p: Vector3; r: number }> => (seg ? at.map((f) => ({ p: seg.a.clone().lerp(seg.b, f), r: (seg.ra + (seg.rb - seg.ra) * f) * k })) : []);

/** Feet (and the shins over them) beside the one who lies under them, each on its own leg's side. */
function astride(c: LeanCharacter, other: LeanCharacter): void {
  if (!other.contact) return;
  const along = lying(other.contact, new Vector3());
  if (!along) return;
  const side = new Vector3(along.z, 0, -along.x);
  const hips = other.contact.capsules.find((k) => k.part === 'hips')!;
  const mid = hips.a.clone().add(hips.b).multiplyScalar(0.5);
  for (const limb of FEET) {
    const own = () => [...balls(c.limbCapsule(limb, 'foot'), [0, 0.5, 1]), ...balls(c.limbCapsule(limb, 'shin'), [0.8, 1], 0.7)];
    const foot = own();
    if (!foot.length || deepest(foot, other.contact.capsules, BODY) <= PRESS) continue;
    const root = c.limbRoot(limb);
    const goal = c.limbEnd(limb);
    if (!root || !goal) continue;
    const s = root.clone().sub(mid).dot(side) >= 0 ? 1 : -1;
    let far = 0;
    while (far < FOOT_MOST) {
      far += 0.02;
      const moved = foot.map((b) => ({ p: b.p.clone().addScaledVector(side, s * far), r: b.r }));
      if (deepest(moved, other.contact.capsules, BODY) <= PRESS) break;
    }
    if (far < FOOT_MOST) c.bendLimb(limb, goal.addScaledVector(side, s * far));
  }
}

/** The hands out of the other's body, the short way. */
function handsOut(c: LeanCharacter, other: LeanCharacter): void {
  const caps = other.contact?.capsules;
  if (!caps) return;
  for (const limb of ARMS) {
    for (let round = 0; round < 2; round++) {
      const hand = c.limbCapsule(limb, 'hand');
      if (!hand) break;
      const move = new Vector3();
      for (const b of balls(hand, [0.2, 0.9], 0.8)) for (const k of caps) {
        if (!ANY.has(k.part)) continue;
        const d = inCapsule(b.p.clone().add(move), b.r, k, away) - PRESS;
        if (d > 0) move.addScaledVector(away, d);
      }
      if (move.length() < LEAST) break;
      if (move.length() > HAND_MOST) move.setLength(HAND_MOST);
      const goal = c.limbEnd(limb);
      if (goal) c.bendLimb(limb, goal.add(move));
    }
  }
}

const UP = new Vector3(0, 1, 0);

/** The arms of one who lies, slid along what they lie on out from under the other's legs (the smallest turn that clears). */
function slideArms(c: LeanCharacter, other: LeanCharacter, along: Vector3): void {
  const caps = other.contact?.capsules;
  if (!caps) return;
  const q = new Quaternion();
  for (const limb of ARMS) {
    const root = c.limbRoot(limb);
    if (!root) continue;
    const own = [...balls(c.limbCapsule(limb, 'upperarm'), [0.45, 0.75, 1], 0.85), ...balls(c.limbCapsule(limb, 'forearm'), [0.5, 1], 0.85), ...balls(c.limbCapsule(limb, 'hand'), [0.8], 0.8)];
    if (!own.length) continue;
    const deep = (angle: number): number => {
      if (!angle) return deepest(own, caps, LEGS);
      q.setFromAxisAngle(UP, angle);
      return deepest(own.map((b) => ({ p: b.p.clone().sub(root).applyQuaternion(q).add(root), r: b.r })), caps, LEGS);
    };
    const now = deep(0);
    if (now <= PRESS + 0.006) continue;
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
      if (d <= PRESS) break;
    }
    if (depth > PRESS) for (let a = TURN; a <= IN_MOST; a += TURN) {
      const d = deep(-outTurn * a);
      if (d < depth - 0.004) {
        depth = d;
        best = -outTurn * a;
      }
      if (d <= PRESS) break;
    }
    if (best) c.turnLimb(limb, q.setFromAxisAngle(UP, best));
  }
}

/** The arms turned about the shoulder out of the other's legs and trunk (one who sits or stands). */
function armsOut(c: LeanCharacter, other: LeanCharacter): void {
  const caps = other.contact?.capsules;
  if (!caps) return;
  for (const limb of ARMS) {
    let best = 0;
    const push = new Vector3();
    for (const b of [...balls(c.limbCapsule(limb, 'upperarm'), [0.5, 0.85], 0.8), ...balls(c.limbCapsule(limb, 'forearm'), [0.5], 0.8)]) for (const k of caps) {
      if (!TRUNK.has(k.part) && k.part !== 'shin') continue;
      const d = inCapsule(b.p, b.r, k, away) - PRESS;
      if (d > best) {
        best = d;
        push.copy(away).multiplyScalar(d);
      }
    }
    if (best > LEAST * 2) c.swingArm(limb, push.length() > 0.12 ? push.setLength(0.12) : push);
  }
}

function overTables(c: LeanCharacter): void {
  for (const limb of ARMS) {
    const hand = c.limbCapsule(limb, 'hand');
    if (!hand) continue;
    for (const t of TABLE_TOPS) {
      const [x0, z0, x1, z1] = t.rect;
      const p = hand.a;
      if (p.x < x0 || p.x > x1 || p.z < z0 || p.z > z1) continue;
      const up = t.y - Math.min(hand.a.y - hand.ra, hand.b.y - hand.rb);
      if (up < LEAST || up > 0.14) continue;
      const goal = c.limbEnd(limb);
      if (goal) c.bendLimb(limb, goal.setY(goal.y + up));
    }
  }
}

/** Puts the limbs right after a scene's pose: him and the girls on him, on a floor at `floor` (null: no floor under them). */
export function catchLimbs(him: LeanCharacter | null, girls: readonly LeanCharacter[], floor: number | null): void {
  const all = [...(him ? [him] : []), ...girls];
  for (const c of all) {
    c.group.updateMatrixWorld(true);
    c.contact?.update();
  }
  const along = new Vector3();
  if (him?.contact) for (const g of girls) {
    if (!g.contact) continue;
    const flat = lying(him.contact, along);
    if (flat) {
      slideArms(him, g, flat);
      astride(g, him);
    } else armsOut(him, g);
    handsOut(g, him);
    handsOut(him, g);
    armsOut(g, him);
  }
  for (const c of all) {
    if (floor !== null) feetUp(c, floor);
    overTables(c);
  }
}

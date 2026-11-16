// The ragdoll's joint limits (ANQ3, SPEC §44.6; pose review, follow-up #45): anatomical limits on the baked points,
// solved with the links every pass. Four kinds:
//   - bend amount (HINGES): knees and elbows bend at most ~150°, the hip flexes at most 125°, spine 75°, neck 70°
//     (a distance span between the chain's ends, by the law of cosines);
//   - bend direction (LIMBS): a knee or an elbow bends one way. Where the shin (forearm) leaves the thigh (upper arm)
//     line is read as a twist about that line from its neutral: the rest bend direction carried by the swing from the
//     rest segment, in the pelvis (chest) frame. The thigh rests hanging and bends back; the upper arm rests out to
//     the side and bends forward, which keeps the neutral smooth over every reachable arm direction. Allowed: hip
//     rotation −35…+55° (+ out), humeral rotation −100…+120° (+ in). A bend past that is turned back: the end rolls
//     about the upper segment, or the joint swivels about the line between the ends when the end rests on something;
//     a nearly straight limb bent the opposite way (a hyperextension) is straightened instead;
//   - swing cones (CONES): the spine and the neck, elliptical (forward, back and sideways limits in the parent frame);
//   - half-spaces (HALVES): a thigh at most 30° behind the coronal plane and across the midline, an upper arm at most
//     55° behind it and across the chest only in front.
// The limits are soft and inelastic: a share of the violation per pass, at most a few millimetres, and the move keeps
// the point's velocity except the part that drove it in (no limit ever flings a limb). Every limit is widened to
// include the start pose: the clip it starts from is natural, and a limit that disagrees would make the body jump.
// Pure: no three.js.
import { isLink, P } from './points.ts';

/** Hinges: [a, joint, c, max bend (degrees)]: the angle between a→joint and joint→c stays within [0, max]. */
export const HINGES: ReadonlyArray<readonly [number, number, number, number]> = [
  [P.hip_l, P.knee_l, P.ankle_l, 150], [P.hip_r, P.knee_r, P.ankle_r, 150],
  [P.shoulder_l, P.elbow_l, P.wrist_l, 150], [P.shoulder_r, P.elbow_r, P.wrist_r, 150],
  [P.pelvis, P.chest, P.neck, 75], [P.chest, P.neck, P.head, 70],
  [P.chest, P.pelvis, P.knee_l, 125], [P.chest, P.pelvis, P.knee_r, 125],
];
/** Hinges whose second segment is not one rigid link get this much slack on the straight side (m). */
const LOOSE = 0.12;

type V3 = [number, number, number];
const DEG = Math.PI / 180;
const at = (x: ArrayLike<number>, i: number): V3 => [x[i * 3]!, x[i * 3 + 1]!, x[i * 3 + 2]!];
/**
 * Moves point i to v. A limit is an inelastic stop: with `prev` (the Verlet previous positions) the point keeps its
 * velocity except the part that drove it into the limit (against the move), and the move itself adds none. Limits
 * fighting each other or the floor then never pump energy into a limb (no kicks); plain position steps would.
 */
function put(x: Float64Array, prev: Float64Array | null, i: number, v: V3): void {
  const k = i * 3;
  if (prev) {
    const move: V3 = [v[0] - x[k]!, v[1] - x[k + 1]!, v[2] - x[k + 2]!];
    const ml = Math.hypot(move[0], move[1], move[2]);
    const vel: V3 = [x[k]! - prev[k]!, x[k + 1]! - prev[k + 1]!, x[k + 2]! - prev[k + 2]!];
    const into = ml > 1e-12 ? Math.min(0, (vel[0] * move[0] + vel[1] * move[1] + vel[2] * move[2]) / ml) : 0;
    for (let c = 0; c < 3; c++) prev[k + c] = v[c]! - (vel[c]! - (into * move[c]!) / (ml || 1));
  }
  x[k] = v[0];
  x[k + 1] = v[1];
  x[k + 2] = v[2];
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const clamp1 = (v: number): number => Math.min(1, Math.max(-1, v));
const smooth = (u: number): number => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
};
/** v turned about the unit axis k by the angle with cosine c and sine s (Rodrigues). */
const turn = (v: V3, k: V3, c: number, s: number): V3 => add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
/** Distance between the hinge's ends at a bend of `deg` (law of cosines; 0° = straight). */
export function hingeSpan(l1: number, l2: number, deg: number): number {
  const inner = Math.PI - deg * DEG;
  return Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(inner)));
}

/**
 * The [shortest, longest] distance between each hinge's ends (2 per hinge): the limit, or the start's span when the
 * start already bends further (widened to the start).
 */
export function hingeSpans(x: ArrayLike<number>): Float64Array {
  const out = new Float64Array(HINGES.length * 2);
  HINGES.forEach(([a, j, c, max], k) => {
    const l1 = len(sub(at(x, j), at(x, a)));
    const l2 = len(sub(at(x, c), at(x, j)));
    out[k * 2] = Math.min(hingeSpan(l1, l2, max), len(sub(at(x, c), at(x, a))));
    out[k * 2 + 1] = l1 + l2 + (isLink(j, c) ? 0 : LOOSE);
  });
  return out;
}

/** The bend (degrees, 0 = straight) of hinge k in a frame of points (tests and QA). */
export function hingeBend(points: ArrayLike<number>, k: number): number {
  const [a, j, c] = HINGES[k]!;
  const v1 = sub(at(points, j), at(points, a));
  const v2 = sub(at(points, c), at(points, j));
  const l = len(v1) * len(v2);
  if (l < 1e-12) return 0;
  return Math.acos(clamp1(dot(v1, v2) / l)) / DEG;
}

/** An orthonormal body frame: its left, its up and its front. */
interface Frame { l: V3; u: V3; f: V3 }
/** The frame of a left-right pair (a − b) and an up pair (hi − lo); the up wins. */
function frameOf(x: ArrayLike<number>, a: number, b: number, lo: number, hi: number): Frame {
  const u = unit(sub(at(x, hi), at(x, lo)));
  const f = unit(cross(sub(at(x, a), at(x, b)), u));
  return { l: cross(u, f), u, f };
}
const pelvisFrame = (x: ArrayLike<number>): Frame => frameOf(x, P.hip_l, P.hip_r, P.pelvis, P.chest);
const chestFrame = (x: ArrayLike<number>): Frame => frameOf(x, P.shoulder_l, P.shoulder_r, P.chest, P.neck);

/** A knee or an elbow: its chain, its side (+1 left) and which it is. */
interface Limb { a: number; j: number; c: number; side: 1 | -1; knee: boolean }
export const LIMBS: readonly Limb[] = [
  { a: P.hip_l, j: P.knee_l, c: P.ankle_l, side: 1, knee: true },
  { a: P.hip_r, j: P.knee_r, c: P.ankle_r, side: -1, knee: true },
  { a: P.shoulder_l, j: P.elbow_l, c: P.wrist_l, side: 1, knee: false },
  { a: P.shoulder_r, j: P.elbow_r, c: P.wrist_r, side: -1, knee: false },
];
/** Allowed twist (degrees): knees = the hip's rotation (+ out), elbows = the humerus' rotation (+ in). */
export const KNEE_TWIST: readonly [number, number] = [-35, 55];
export const ELBOW_TWIST: readonly [number, number] = [-100, 120];
/** Below this bend (degrees) the bend has no direction; the twist limit fades in up to FULL_BEND. */
export const MIN_BEND = 5;
export const FULL_BEND = 20;
/**
 * Past the allowed range by more than this (degrees) a limb bent less than STRAIGHTEN_BEND bends the wrong way (it
 * went through straight): it is straightened. A more bent one is turned back like any other.
 */
const WRONG_WAY = 45;
const STRAIGHTEN_BEND = 45;
/** Farthest a limit moves a point in one pass (m; 3 cm a substep): a far violation is undone over frames, not flung. */
const MAX_MOVE = 0.003;

/** A limb's bend (degrees), its twist (degrees, anatomical sign) and its upper segment's unit direction. */
interface LimbReading { bend: number; twist: number; t: V3; sign: number }

/** Reads a limb (scalar math: it runs four times a solver pass). */
function readLimb(x: ArrayLike<number>, limb: Limb, frame: Frame): LimbReading | null {
  const a = limb.a * 3;
  const j = limb.j * 3;
  const c = limb.c * 3;
  let tx = x[j]! - x[a]!;
  let ty = x[j + 1]! - x[a + 1]!;
  let tz = x[j + 2]! - x[a + 2]!;
  const tl = Math.hypot(tx, ty, tz);
  const sx = x[c]! - x[j]!;
  const sy = x[c + 1]! - x[j + 1]!;
  const sz = x[c + 2]! - x[j + 2]!;
  const sl = Math.hypot(sx, sy, sz);
  if (tl < 1e-9 || sl < 1e-9) return null;
  tx /= tl;
  ty /= tl;
  tz /= tl;
  const st = tx * sx + ty * sy + tz * sz;
  const bend = Math.acos(clamp1(st / sl)) / DEG;
  // The neutral: thigh hanging (−up) bending back (−front); upper arm out to its side bending forward, carried by the
  // swing r → t (Rodrigues with k = r × t: v·c + k × v + k (k·v)(1 − c) / |k|²).
  const r = limb.knee ? mul(frame.u, -1) : mul(frame.l, limb.side);
  const v = limb.knee ? mul(frame.f, -1) : frame.f;
  const kx = r[1] * tz - r[2] * ty;
  const ky = r[2] * tx - r[0] * tz;
  const kz = r[0] * ty - r[1] * tx;
  const kk = kx * kx + ky * ky + kz * kz;
  const cs = r[0] * tx + r[1] * ty + r[2] * tz;
  if (cs < -0.98 || (kk < 1e-18 && cs <= 0)) return null;
  const kv = kk < 1e-18 ? 0 : ((kx * v[0] + ky * v[1] + kz * v[2]) * (1 - cs)) / kk;
  const cx = kk < 1e-18 ? v[0] : v[0] * cs + (ky * v[2] - kz * v[1]) + kx * kv;
  const cy = kk < 1e-18 ? v[1] : v[1] * cs + (kz * v[0] - kx * v[2]) + ky * kv;
  const cz = kk < 1e-18 ? v[2] : v[2] * cs + (kx * v[1] - ky * v[0]) + kz * kv;
  // Both across t (not unit: atan2 only needs their common scale): the reference and the bend direction.
  const ct = cx * tx + cy * ty + cz * tz;
  const rx = cx - tx * ct;
  const ry = cy - ty * ct;
  const rz = cz - tz * ct;
  const dx = sx - tx * st;
  const dy = sy - ty * st;
  const dz = sz - tz * st;
  const phi = Math.atan2(tx * (ry * dz - rz * dy) + ty * (rz * dx - rx * dz) + tz * (rx * dy - ry * dx), rx * dx + ry * dy + rz * dz) / DEG;
  // Turning the bend about t by +φ is internal rotation for a left arm and external rotation for a right leg.
  const sign = limb.knee ? -limb.side : limb.side;
  return { bend, twist: sign * phi, t: [tx, ty, tz], sign };
}

/** QA and tests: each limb's [bend, twist] (degrees; twist NaN when the limb is too straight to have one). */
export function limbTwists(points: ArrayLike<number>): Array<[number, number]> {
  const pelvis = pelvisFrame(points);
  const chest = chestFrame(points);
  return LIMBS.map((limb) => {
    const r = readLimb(points, limb, limb.knee ? pelvis : chest);
    return r ? [r.bend, r.bend >= MIN_BEND ? r.twist : Number.NaN] : [0, Number.NaN];
  });
}

/** The spine and the neck: the child direction's swing in the parent frame (forward / back / sideways, degrees). */
interface Cone { j: number; c: number; chest: boolean; fwd: number; back: number; side: number }
export const CONES: readonly Cone[] = [
  { j: P.chest, c: P.neck, chest: false, fwd: 75, back: 30, side: 40 },
  { j: P.neck, c: P.head, chest: true, fwd: 65, back: 45, side: 40 },
];

/** How far a cone's child direction is out (1 = on the limit) and its pitch and side angles (degrees). */
function readCone(x: ArrayLike<number>, cone: Cone, frame: Frame): { out: number; pitch: number; side: number } {
  const d = sub(at(x, cone.c), at(x, cone.j));
  const pitch = Math.atan2(dot(d, frame.f), dot(d, frame.u)) / DEG;
  const side = Math.atan2(dot(d, frame.l), dot(d, frame.u)) / DEG;
  return { out: Math.hypot(pitch / (pitch >= 0 ? cone.fwd : cone.back), side / cone.side), pitch, side };
}

/** QA and tests: each cone's [pitch, side, how far out (≤ 1 inside)]. */
export function coneReadings(points: ArrayLike<number>): Array<[number, number, number]> {
  const pelvis = pelvisFrame(points);
  const chest = chestFrame(points);
  return CONES.map((cone) => {
    const r = readCone(points, cone, cone.chest ? chest : pelvis);
    return [r.pitch, r.side, r.out];
  });
}

/**
 * Half-space limits on a limb's upper segment d (unit) in its parent frame: out·d + k·min(0, front·d) ≥ −b for the
 * "across" limit (k > 0: stricter behind the body), front·d ≥ −b for the "behind" limit.
 */
interface Half { a: number; j: number; side: 1 | -1; chest: boolean; behind: number; across: number; acrossBehind: number }
export const HALVES: readonly Half[] = [
  { a: P.hip_l, j: P.knee_l, side: 1, chest: false, behind: Math.sin(30 * DEG), across: Math.sin(30 * DEG), acrossBehind: 0 },
  { a: P.hip_r, j: P.knee_r, side: -1, chest: false, behind: Math.sin(30 * DEG), across: Math.sin(30 * DEG), acrossBehind: 0 },
  { a: P.shoulder_l, j: P.elbow_l, side: 1, chest: true, behind: Math.sin(55 * DEG), across: Math.sin(50 * DEG), acrossBehind: 0.9 },
  { a: P.shoulder_r, j: P.elbow_r, side: -1, chest: true, behind: Math.sin(55 * DEG), across: Math.sin(50 * DEG), acrossBehind: 0.9 },
];

/** The two half-space margins of a segment direction (≥ 0 inside): [behind, across]. */
function halfMargins(d: V3, half: Half, frame: Frame): [number, number] {
  const front = dot(d, frame.f);
  const out = dot(d, frame.l) * half.side;
  return [front + half.behind, out + half.across + half.acrossBehind * Math.min(0, front)];
}

/** What a bake widened to its start: twist ranges, cone scales and half-space slack. */
export interface LimitState {
  twist: Array<readonly [number, number]>;
  cone: Float64Array;
  half: Float64Array;
}

/** The limits widened to include the start pose `x0`. */
export function prepareLimits(x0: ArrayLike<number>): LimitState {
  const pelvis = pelvisFrame(x0);
  const chest = chestFrame(x0);
  const twist = LIMBS.map((limb): readonly [number, number] => {
    const [lo, hi] = limb.knee ? KNEE_TWIST : ELBOW_TWIST;
    const r = readLimb(x0, limb, limb.knee ? pelvis : chest);
    if (!r || r.bend < FULL_BEND) return [lo, hi];
    return [Math.min(lo, r.twist), Math.max(hi, r.twist)];
  });
  const cone = new Float64Array(CONES.map((c) => Math.max(1, readCone(x0, c, c.chest ? chest : pelvis).out)));
  const half = new Float64Array(HALVES.length * 2);
  HALVES.forEach((h, k) => {
    const d = unit(sub(at(x0, h.j), at(x0, h.a)));
    const m = halfMargins(d, h, h.chest ? chest : pelvis);
    half[k * 2] = Math.min(0, m[0]);
    half[k * 2 + 1] = Math.min(0, m[1]);
  });
  return { twist, cone, half };
}

/** A move shortened to at most MAX_MOVE. */
const capped = (d: V3): V3 => {
  const l = len(d);
  return l > MAX_MOVE ? mul(d, MAX_MOVE / l) : d;
};

/**
 * Point c turned about j toward the unit direction `d`, `share` of the angle and at most MAX_MOVE along its arc (its
 * distance from j is kept).
 */
function turnedToward(j: V3, c: V3, d: V3, share: number): V3 {
  const r = sub(c, j);
  const l = len(r);
  const now = mul(r, 1 / (l || 1));
  const axis = cross(now, d);
  const s = len(axis);
  const angle = Math.atan2(s, dot(now, d));
  if (s < 1e-12 || l < 1e-9) return c;
  const step = Math.min(angle * share, MAX_MOVE / l);
  return add(j, turn(r, mul(axis, 1 / s), Math.cos(step), Math.sin(step)));
}

/**
 * Straightens a limb bent the wrong way: the joint goes toward the line between the ends and the ends away from it,
 * by their inverse masses (`share` of the way, at most MAX_MOVE each). A joint resting on the support is not pushed
 * down into it: only the ends move then (a prone knee on the bed, the hip and the ankle still falling).
 */
function straighten(x: Float64Array, prev: Float64Array | null, inv: ArrayLike<number>, limb: Limb, share: number, contact: ArrayLike<number> | null): void {
  const a = at(x, limb.a);
  const c = at(x, limb.c);
  const j = at(x, limb.j);
  const span = sub(c, a);
  const ll = dot(span, span);
  if (ll < 1e-12) return;
  const t = Math.min(1, Math.max(0, dot(sub(j, a), span) / ll));
  const toLine = sub(add(a, mul(span, t)), j);
  const pinned = !!contact?.[limb.j] && toLine[1] < 0;
  const wj = pinned ? 0 : inv[limb.j]!;
  const wa = inv[limb.a]! * (1 - t);
  const wc = inv[limb.c]! * t;
  const k = share / (wj + wa * (1 - t) + wc * t);
  if (wj > 0) put(x, prev, limb.j, add(j, capped(mul(toLine, k * wj))));
  put(x, prev, limb.a, sub(a, capped(mul(toLine, k * wa))));
  put(x, prev, limb.c, sub(c, capped(mul(toLine, k * wc))));
}

/** The joint turned about the line between the chain's ends by `angle` (radians): both ends stay where they are. */
function swiveled(x: ArrayLike<number>, limb: Limb, angle: number): V3 {
  const a = at(x, limb.a);
  const axis = unit(sub(at(x, limb.c), a));
  return add(a, turn(sub(at(x, limb.j), a), axis, Math.cos(angle), Math.sin(angle)));
}

const wrap180 = (deg: number): number => ((deg % 360) + 540) % 360 - 180;

/**
 * Turns a limb's bend back into its twist range by one of two moves: the end turns about the upper segment (the femur
 * or humerus rolls), or the joint swivels about the line between the ends (a planted foot's knee turns in or out).
 * The roll is tried first; a move that would push a point resting on the support down into it is skipped (the support
 * would only lift it back and slide it sideways), and when both are blocked the limb is left for the body to roll.
 */
function solveLimb(x: Float64Array, prev: Float64Array | null, inv: ArrayLike<number>, limb: Limb, frame: Frame, range: readonly [number, number], stiffness: number, contact: ArrayLike<number> | null): void {
  const r = readLimb(x, limb, frame);
  if (!r || r.bend < MIN_BEND) return;
  const [lo, hi] = range;
  if (r.twist >= lo && r.twist <= hi) return;
  // The way back to the range is the shorter turn: down to hi or up (round) to lo.
  const downToHi = r.twist > hi ? r.twist - hi : r.twist + 360 - hi;
  const upToLo = r.twist < lo ? lo - r.twist : lo + 360 - r.twist;
  const fade = smooth((r.bend - MIN_BEND) / (FULL_BEND - MIN_BEND));
  if (Math.min(downToHi, upToLo) > WRONG_WAY && r.bend < STRAIGHTEN_BEND) {
    // A hyperextension is plain to see however little it bends: no fade.
    straighten(x, prev, inv, limb, stiffness, contact);
    return;
  }
  const want = (downToHi < upToLo ? -downToHi : upToLo) * stiffness * fade;
  const blocked = (i: number, to: V3): boolean => !!contact?.[i] && to[1] < x[i * 3 + 1]!;
  const j = at(x, limb.j);
  const c = at(x, limb.c);
  const shin = sub(c, j);
  const most = MAX_MOVE / Math.max(len(sub(shin, mul(r.t, dot(shin, r.t)))), 0.01);
  const angle = Math.max(-most, Math.min(most, want * r.sign * DEG));
  const roll = add(j, turn(shin, r.t, Math.cos(angle), Math.sin(angle)));
  if (!blocked(limb.c, roll)) {
    put(x, prev, limb.c, roll);
    return;
  }
  // How the twist answers a small trial swivel (it depends on the bend and the hip or shoulder angle).
  x.set(swiveled(x, limb, 2 * DEG), limb.j * 3);
  const trial = readLimb(x, limb, frame);
  x.set(j, limb.j * 3);
  const slope = trial ? wrap180(trial.twist - r.twist) / 2 : 0;
  if (Math.abs(slope) < 0.3) return;
  const a = at(x, limb.a);
  const axis = unit(sub(c, a));
  const swing = MAX_MOVE / Math.max(len(sub(sub(j, a), mul(axis, dot(sub(j, a), axis)))), 0.01) / DEG;
  const swivel = swiveled(x, limb, Math.max(-swing, Math.min(swing, want / slope)) * DEG);
  if (!blocked(limb.j, swivel)) put(x, prev, limb.j, swivel);
}

function solveCone(x: Float64Array, prev: Float64Array | null, cone: Cone, frame: Frame, scale: number, stiffness: number): void {
  const r = readCone(x, cone, frame);
  const out = r.out / scale;
  if (out <= 1) return;
  const pitch = (r.pitch / out) * DEG;
  const side = (r.side / out) * DEG;
  const d = unit(add(add(frame.u, mul(frame.f, Math.tan(pitch))), mul(frame.l, Math.tan(side))));
  put(x, prev, cone.c, turnedToward(at(x, cone.j), at(x, cone.c), d, stiffness));
}

function solveHalf(x: Float64Array, prev: Float64Array | null, half: Half, frame: Frame, slack: readonly [number, number], stiffness: number): void {
  const a = at(x, half.a);
  const j = at(x, half.j);
  const l = len(sub(j, a));
  if (l < 1e-9) return;
  let d = mul(sub(j, a), 1 / l);
  const [behind, acrossM] = halfMargins(d, half, frame);
  if (behind >= slack[0] && acrossM >= slack[1]) return;
  if (behind < slack[0]) d = unit(add(d, mul(frame.f, slack[0] - behind)));
  const m = halfMargins(d, half, frame)[1];
  if (m < slack[1]) {
    const n = add(mul(frame.l, half.side), dot(d, frame.f) < 0 ? mul(frame.f, half.acrossBehind) : [0, 0, 0]);
    d = unit(add(d, mul(n, (slack[1] - m) / dot(n, n))));
  }
  put(x, prev, half.j, turnedToward(a, j, d, stiffness));
}

/**
 * One pass of the bend-direction, cone and half-space limits on the points `x` (in place; `prev`, the previous
 * positions, moves along: see put; `inv`, the inverse masses). `contact` flags the points resting on the support.
 */
export function solveLimits(x: Float64Array, prev: Float64Array | null, inv: ArrayLike<number>, state: LimitState, stiffness: number, contact: ArrayLike<number> | null = null): void {
  // The frames once a pass (the cones move the neck and head a little; the next pass reads them again).
  const pelvis = pelvisFrame(x);
  const chest = chestFrame(x);
  CONES.forEach((cone, k) => solveCone(x, prev, cone, cone.chest ? chest : pelvis, state.cone[k]!, stiffness));
  HALVES.forEach((h, k) => solveHalf(x, prev, h, h.chest ? chest : pelvis, [state.half[k * 2]!, state.half[k * 2 + 1]!], stiffness));
  LIMBS.forEach((limb, k) => solveLimb(x, prev, inv, limb, limb.knee ? pelvis : chest, state.twist[k]!, stiffness, contact));
}

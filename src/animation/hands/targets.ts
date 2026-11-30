// Hand targets (SPEC §43.2, QR2): an idle or seated hand rests on what is near: an armrest, a knee or thigh, a table
// edge, the seat, or a neighbour's shoulder when keyed. The viewport gathers candidates (viewport/hands/handTargets.ts:
// QR1's armrests and lap points, table tops in reach from rays, the keyed shoulder) and this picks one per hand:
// a keyed shoulder wins; else the best kind in reach (armrest, table edge, knee or thigh, seat), the nearest to the
// hand as it hangs among equals. Resting hands drape their fingers over the surface and turn the palm onto it
// (wrist aligned to the surface normal). A keyed rest moves the hand there over REST_MOVE_S. Follow-up #45 (SPEC §49.3):
// a keyed rest may name a `part` of the other body (a face point, a wrist, the chest…): the hand goes onto that spot of
// the live posed body (kind 'body', as keyed as a shoulder; reach/landmarks.ts, hands/bodyParts.ts). Pure.

export type Vec3 = [number, number, number];
export type HandSide = 'l' | 'r';

export const TARGET_KINDS = ['shoulder', 'armrest', 'table', 'knee', 'thigh', 'seat', 'body'] as const;
export type HandTargetKind = (typeof TARGET_KINDS)[number];

/** Lower = preferred. */
const PRIORITY: Record<HandTargetKind, number> = { shoulder: 0, body: 0, armrest: 1, table: 2, knee: 3, thigh: 3, seat: 4 };

/**
 * Follow-up #45: the parts of another body a keyed rest can name (landmark names; `hand_l` / `hand_r` = the wrists,
 * `head` = the crown). Without a part a keyed rest is the shoulder as before.
 */
export const HAND_REST_PARTS = [
  'mouth', 'nose', 'cheek_l', 'cheek_r', 'chin', 'forehead', 'ear_l', 'ear_r', 'head',
  'shoulder_l', 'shoulder_r', 'chest', 'belly', 'hand_l', 'hand_r', 'knee_l', 'knee_r',
] as const;
export type HandRestPart = (typeof HAND_REST_PARTS)[number];

export const isHandRestPart = (v: unknown): v is HandRestPart => typeof v === 'string' && (HAND_REST_PARTS as readonly string[]).includes(v);

/** A keyed target: shoulders and parts of another body (they skip the standing hand's move limit). */
const keyed = (kind: HandTargetKind): boolean => kind === 'shoulder' || kind === 'body';

export interface HandCandidate {
  kind: HandTargetKind;
  /** Where the wrist goes (world). */
  point: Vec3;
  /** The surface normal there (world, unit). */
  normal: Vec3;
}

export interface HandChoiceInput {
  side: HandSide;
  shoulder: Vec3;
  /** Where the wrist is now (the clip). */
  wrist: Vec3;
  /** Arm reach (upper arm + forearm). */
  reach: number;
  candidates: readonly HandCandidate[];
  /** Standing hands only take targets this close to where they hang (m). */
  maxMove?: number;
}

/** Candidates beyond this fraction of the reach are not taken (the arm would lock straight); a table edge beside a
 * standing body is taken up to the full reach (the arm hangs nearly straight onto it). */
export const REACH_FRACTION = 0.95;
export const TABLE_REACH_FRACTION = 1.0;
/**
 * Follow-up #65: a keyed rest that holds another body's wrist (`hand_l` / `hand_r`) may straighten the arm: pinning a
 * wrist down from above is done with a straight arm (on all fours over him, her hand round his raised wrist was 0.5 cm
 * past the 0.95 gate and kept letting go).
 */
export const HOLD_REACH_FRACTION = 1.0;
/** A keyed rest moves the hand over this long (s). */
export const REST_MOVE_S = 0.4;

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The target a hand takes, or null for none in reach. */
export function chooseHandTarget(input: HandChoiceInput): HandCandidate | null {
  let best: HandCandidate | null = null;
  let bestKey = Infinity;
  for (const c of input.candidates) {
    if (dist(input.shoulder, c.point) > input.reach * (c.kind === 'table' ? TABLE_REACH_FRACTION : REACH_FRACTION)) continue;
    const move = dist(input.wrist, c.point);
    if (!keyed(c.kind) && input.maxMove !== undefined && move > input.maxMove) continue;
    const key = PRIORITY[c.kind] * 10 + move;
    if (key < bestKey) {
      bestKey = key;
      best = c;
    }
  }
  return best;
}

/** A table edge point for a hand: the edge point nearest the shoulder's projection, pulled 6 cm onto the top. */
export function tableEdgePoint(edgeA: Vec3, edgeB: Vec3, shoulder: Vec3, inward: Vec3, topY: number): Vec3 {
  const ab: Vec3 = [edgeB[0] - edgeA[0], 0, edgeB[2] - edgeA[2]];
  const l2 = ab[0] * ab[0] + ab[2] * ab[2];
  const u = l2 > 1e-9 ? Math.min(1, Math.max(0, ((shoulder[0] - edgeA[0]) * ab[0] + (shoulder[2] - edgeA[2]) * ab[2]) / l2)) : 0;
  return [edgeA[0] + ab[0] * u + inward[0] * 0.06, topY + 0.03, edgeA[2] + ab[2] * u + inward[2] * 0.06];
}

/**
 * A keyed hand rest: from `t` on, the hand rests on the target character's shoulder (or nothing: null). Follow-up #45:
 * with a `part`, on that part of the target's body instead (`side` is then unused).
 */
export interface HandRestKey {
  t: number;
  hand: HandSide;
  target: { id: string; side: HandSide; part?: HandRestPart } | null;
}

/** A hand's rest at t: the target and its weight; follow-up #45: the target it moves on from and how far (0–1). */
export interface RestState {
  target: HandRestKey['target'];
  weight: number;
  /** The previous key's target while the hand moves from it to `target` (both set: blend 0 → 1 over REST_MOVE_S). */
  from?: HandRestKey['target'];
  blend?: number;
}

/** The active rest of a hand at t and its weight (0–1, smoothstep over REST_MOVE_S after each key). */
export function restAt(keys: readonly HandRestKey[] | undefined, hand: HandSide, t: number): RestState {
  if (!keys?.length) return { target: null, weight: 0 };
  const own = keys.filter((k) => k.hand === hand).sort((a, b) => a.t - b.t);
  let current: HandRestKey | null = null;
  let previous: HandRestKey | null = null;
  for (const k of own) {
    if (k.t > t) break;
    previous = current;
    current = k;
  }
  if (!current) return { target: null, weight: 0 };
  const u = Math.min(1, Math.max(0, (t - current.t) / REST_MOVE_S));
  const s = u * u * (3 - 2 * u);
  if (current.target) return previous?.target ? { target: current.target, weight: 1, from: previous.target, blend: s } : { target: current.target, weight: s };
  // Letting go: the previous target fades out.
  return previous?.target ? { target: previous.target, weight: 1 - s } : { target: null, weight: 0 };
}

/** The wrist on a shoulder: on top of the shoulder joint, a little toward the back and the neck. */
export function shoulderPoint(shoulder: Vec3, neck: Vec3, up: Vec3, back: Vec3, scale: number): Vec3 {
  const toNeck: Vec3 = [neck[0] - shoulder[0], 0, neck[2] - shoulder[2]];
  return [
    shoulder[0] + toNeck[0] * 0.25 + up[0] * 0.07 * scale + back[0] * 0.02 * scale,
    shoulder[1] + up[1] * 0.07 * scale + back[1] * 0.02 * scale,
    shoulder[2] + toNeck[2] * 0.25 + up[2] * 0.07 * scale + back[2] * 0.02 * scale,
  ];
}

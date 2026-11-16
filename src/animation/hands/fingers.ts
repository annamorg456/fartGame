// Finger poses (SPEC §43.2, QR2): a small hand pose library (relaxed, loose fist, point, open, small grip, large grip,
// draped on a surface) as per-finger joint flexion and spread in degrees, blended per hand by weight, plus the relax
// floor: a finger the clips leave ramrod straight is curled to at least the relaxed minimum, unless the hand is
// pointing (the index straight while the other fingers curl). The rig side (fingerRig.ts) turns the numbers into
// bone rotations about axes measured on the skeleton. Pure.

export const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export type FingerName = (typeof FINGER_NAMES)[number];

export const HAND_POSES = ['relaxed', 'loose-fist', 'point', 'open', 'small-grip', 'large-grip', 'draped'] as const;
export type HandPoseId = (typeof HAND_POSES)[number];

export const HAND_POSE_LABELS: Record<HandPoseId, string> = {
  relaxed: 'Relaxed',
  'loose-fist': 'Loose fist',
  point: 'Point',
  open: 'Open',
  'small-grip': 'Small grip',
  'large-grip': 'Large grip',
  draped: 'Draped on a surface',
};

/** One finger: flexion of its three joints (degrees, + = toward the palm) and the spread of the first (+ = away from the middle finger). */
export interface FingerShape {
  curl: readonly [number, number, number];
  spread: number;
}
export type HandShape = Record<FingerName, FingerShape>;

const f = (a: number, b: number, c: number, spread = 0): FingerShape => ({ curl: [a, b, c], spread });

/** The library (thumb joints: 01 swings it across the palm, 02 and 03 bend it). */
export const POSE_SHAPES: Record<HandPoseId, HandShape> = {
  relaxed: { thumb: f(8, 10, 8, 2), index: f(12, 18, 10, 2), middle: f(16, 22, 12), ring: f(20, 26, 14, -2), pinky: f(24, 30, 16, -5) },
  'loose-fist': { thumb: f(28, 30, 24), index: f(58, 72, 45), middle: f(62, 76, 48), ring: f(64, 78, 50, -1), pinky: f(66, 80, 52, -2) },
  point: { thumb: f(30, 34, 24), index: f(2, 3, 2, 1), middle: f(82, 95, 60), ring: f(84, 95, 60, -1), pinky: f(86, 95, 60, -2) },
  open: { thumb: f(-4, 2, 2, 8), index: f(4, 5, 3, 7), middle: f(4, 5, 3), ring: f(5, 6, 3, -6), pinky: f(6, 6, 4, -12) },
  'small-grip': { thumb: f(22, 24, 18), index: f(38, 48, 30), middle: f(44, 54, 34), ring: f(48, 58, 36, -1), pinky: f(52, 62, 38, -2) },
  'large-grip': { thumb: f(12, 14, 10, 6), index: f(22, 30, 18, 4), middle: f(26, 34, 20), ring: f(30, 38, 22, -3), pinky: f(34, 42, 24, -7) },
  draped: { thumb: f(6, 8, 6, 3), index: f(8, 22, 16, 2), middle: f(10, 24, 17), ring: f(12, 26, 18, -2), pinky: f(14, 28, 19, -4) },
};

/** The relax floor: no finger joint straighter than this (degrees) unless pointing. */
export const MIN_CURL: Record<FingerName, readonly [number, number, number]> = {
  thumb: [0, 5, 4],
  index: [7, 10, 6],
  middle: [9, 12, 7],
  ring: [11, 14, 8],
  pinky: [13, 16, 9],
};

/** Weighted blend of library poses (weights normalized; none = relaxed). */
export function blendShapes(weights: Partial<Record<HandPoseId, number>>): HandShape {
  let total = 0;
  for (const id of HAND_POSES) total += Math.max(0, weights[id] ?? 0);
  if (total <= 1e-6) return POSE_SHAPES.relaxed;
  const out = {} as Record<FingerName, { curl: [number, number, number]; spread: number }>;
  for (const name of FINGER_NAMES) out[name] = { curl: [0, 0, 0], spread: 0 };
  for (const id of HAND_POSES) {
    const w = Math.max(0, weights[id] ?? 0) / total;
    if (w <= 0) continue;
    const shape = POSE_SHAPES[id];
    for (const name of FINGER_NAMES) {
      const src = shape[name];
      const dst = out[name];
      dst.curl[0] += src.curl[0] * w;
      dst.curl[1] += src.curl[1] * w;
      dst.curl[2] += src.curl[2] * w;
      dst.spread += src.spread * w;
    }
  }
  return out;
}

/** Linear blend of two shapes (u = 0 → a, 1 → b). */
export function mixShapes(a: HandShape, b: HandShape, u: number): HandShape {
  const k = Math.min(1, Math.max(0, u));
  const out = {} as Record<FingerName, FingerShape>;
  for (const name of FINGER_NAMES) {
    const x = a[name];
    const y = b[name];
    out[name] = {
      curl: [x.curl[0] + (y.curl[0] - x.curl[0]) * k, x.curl[1] + (y.curl[1] - x.curl[1]) * k, x.curl[2] + (y.curl[2] - x.curl[2]) * k],
      spread: x.spread + (y.spread - x.spread) * k,
    };
  }
  return out;
}

/** Pointing: the index nearly straight while the middle, ring and pinky curl well past the relaxed pose. */
export function isPointing(curls: Readonly<Record<FingerName, readonly number[]>>): boolean {
  const sum = (c: readonly number[]): number => (c[0] ?? 0) + (c[1] ?? 0) + (c[2] ?? 0);
  return sum(curls.index) < 25 && sum(curls.middle) > 110 && sum(curls.ring) > 110;
}

/** Extra flexion (degrees) a joint needs to reach the relax floor (0 when it already curls enough or the hand points). */
export function relaxDeficit(finger: FingerName, joint: 0 | 1 | 2, curl: number, pointing: boolean): number {
  if (pointing && finger === 'index') return 0;
  const min = MIN_CURL[finger][joint];
  return curl < min ? min - curl : 0;
}

/** Finger bone name on the rig (`index_02_l`). */
export const fingerBone = (finger: FingerName, joint: 0 | 1 | 2, side: 'l' | 'r'): string => `${finger}_0${joint + 1}_${side}`;

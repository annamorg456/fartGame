// QR3 (SPEC §43.3): posture styles. Each style is an additive pose offset (degrees around the character's rest-global
// axes, applied with tweaks/carried.ts after the clips: X = the character's left, so +X flexes forward / chin down;
// Y = up; Z = forward, so +Z raises the left side) plus timing and amplitude tweaks on idles, walks and reactions, and
// how strongly the style anticipates and overlaps. The offset shows fully standing and walking, partly seated or
// kneeling, not lying. Pure data and math.

export const POSTURE_STYLES = ['neutral', 'confident', 'slouchy', 'shy', 'energetic', 'tired'] as const;
export type PostureStyle = (typeof POSTURE_STYLES)[number];

export const POSTURE_LABELS: Readonly<Record<PostureStyle, string>> = {
  neutral: 'Neutral', confident: 'Confident', slouchy: 'Slouchy', shy: 'Shy', energetic: 'Energetic', tired: 'Tired',
};

type Deg = readonly [number, number, number];

export interface PostureDef {
  /** Additive offsets per bone (degrees, rest-global axes). */
  offsets: Readonly<Record<string, Deg>>;
  /** Clip rate of loops (idles, unmatched walks) and of one-shots (reactions, transitions). */
  speed: { loop: number; oneshot: number };
  /** Motion amplitude of loops around their mean, per body part. */
  amplitude: { lower: number; upper: number; head: number };
  /** Anticipation and overshoot strength, and the wind-up time factor (> 1 = a longer wind-up). */
  anticipation: number;
  windup: number;
  /** Overlapping action strength. */
  overlap: number;
}

/** Mirrors a left-side offset onto the right (Y and Z flip). */
const mirror = (d: Deg): Deg => [d[0], -d[1], -d[2]];
const sides = (bone: string, left: Deg): Record<string, Deg> => ({ [`${bone}_l`]: left, [`${bone}_r`]: mirror(left) });

const NEUTRAL: PostureDef = {
  offsets: {}, speed: { loop: 1, oneshot: 1 }, amplitude: { lower: 1, upper: 1, head: 1 }, anticipation: 1, windup: 1, overlap: 1,
};

export const POSTURES: Readonly<Record<PostureStyle, PostureDef>> = {
  neutral: NEUTRAL,
  // Chest up, shoulders back, chin up, arms a little away from the body; crisp timing.
  confident: {
    offsets: {
      spine_02: [-3, 0, 0], spine_03: [-6, 0, 0], neck_01: [-2, 0, 0], head: [-5, 0, 0],
      ...sides('clavicle', [0, 7, 0]), ...sides('upperarm', [0, 0, 5]),
    },
    speed: { loop: 1, oneshot: 1.05 }, amplitude: { lower: 1, upper: 1.1, head: 1 }, anticipation: 1.1, windup: 0.9, overlap: 0.9,
  },
  // A rounded back, the head pushed forward (chin level), shoulders forward and down; lazy timing.
  slouchy: {
    offsets: {
      spine_01: [5, 0, 0], spine_02: [7, 0, 0], spine_03: [6, 0, 0], neck_01: [8, 0, 0], head: [-8, 0, 0],
      ...sides('clavicle', [0, -7, -4]), ...sides('upperarm', [0, 0, -2]),
    },
    speed: { loop: 0.9, oneshot: 0.92 }, amplitude: { lower: 0.9, upper: 0.85, head: 0.9 }, anticipation: 0.8, windup: 1.2, overlap: 1.25,
  },
  // Head down and tilted, shoulders up and in, arms close; small, hesitant moves.
  shy: {
    offsets: {
      spine_03: [4, 0, 0], neck_01: [7, 0, 0], head: [11, 0, 5],
      ...sides('clavicle', [0, -5, 5]), ...sides('upperarm', [0, 0, -5]),
    },
    speed: { loop: 0.95, oneshot: 0.9 }, amplitude: { lower: 0.85, upper: 0.8, head: 0.85 }, anticipation: 0.9, windup: 1.3, overlap: 1.1,
  },
  // Chest up, weight a little forward, arms ready; fast, bigger moves.
  energetic: {
    offsets: {
      spine_01: [3, 0, 0], spine_03: [-4, 0, 0], head: [-3, 0, 0], ...sides('upperarm', [0, 0, 4]),
    },
    speed: { loop: 1.15, oneshot: 1.15 }, amplitude: { lower: 1.1, upper: 1.25, head: 1.15 }, anticipation: 1.3, windup: 0.8, overlap: 0.8,
  },
  // A slumped back, the head hanging, shoulders dropped; slow, small moves that lag.
  tired: {
    offsets: {
      spine_02: [5, 0, 0], spine_03: [7, 0, 0], neck_01: [6, 0, 0], head: [10, 0, 0],
      ...sides('clavicle', [0, -3, -6]), ...sides('upperarm', [0, 0, -3]),
    },
    speed: { loop: 0.82, oneshot: 0.85 }, amplitude: { lower: 0.8, upper: 0.7, head: 0.8 }, anticipation: 0.6, windup: 1.3, overlap: 1.4,
  },
};

export const postureDef = (style: PostureStyle | undefined): PostureDef => POSTURES[style ?? 'neutral'] ?? NEUTRAL;

/** How much of the style's pose offset shows for a base clip posture (standing 1, seated 0.6, lying 0). */
export function postureShare(posture: string | undefined): number {
  switch (posture) {
    case 'sit': case 'kneel': return 0.6;
    case 'lie_back': case 'lie_front': case 'lie_side': return 0;
    default: return 1;
  }
}

const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;

/** A style's def blended toward neutral by `amount` (0 = neutral, 1 = the style). */
export function scaledPosture(style: PostureStyle, amount: number): PostureDef {
  const def = postureDef(style);
  const u = Math.min(1, Math.max(0, amount));
  if (u >= 1 || style === 'neutral') return def;
  const offsets: Record<string, Deg> = {};
  for (const [bone, d] of Object.entries(def.offsets)) offsets[bone] = [d[0] * u, d[1] * u, d[2] * u];
  return {
    offsets,
    speed: { loop: lerp(1, def.speed.loop, u), oneshot: lerp(1, def.speed.oneshot, u) },
    amplitude: { lower: lerp(1, def.amplitude.lower, u), upper: lerp(1, def.amplitude.upper, u), head: lerp(1, def.amplitude.head, u) },
    anticipation: lerp(1, def.anticipation, u), windup: lerp(1, def.windup, u), overlap: lerp(1, def.overlap, u),
  };
}

/** The offsets at a base share (0–1): every angle scaled. Bones without an offset are absent. */
export function postureOffsets(def: PostureDef, share: number): Array<[string, [number, number, number]]> {
  if (share <= 1e-4) return [];
  return Object.entries(def.offsets).map(([bone, d]) => [bone, [d[0] * share, d[1] * share, d[2] * share]]);
}

// Per-style hair motion (HAIR1, SPEC §42). Long, wavy, braided, tied and bob styles move on guide chains (chains.ts);
// short styles only wobble at the tips (from `_hairdist`, the distance to the skin); the afro and the bun wobble as one
// soft volume. Beards never move. Values are per style id with a fallback per Hair tab category, so a style added to
// the pipeline later still moves sensibly. Pure.

export type HairRig = 'chains' | 'wobble' | 'rigid';

export interface HairStyleMotion {
  rig: HairRig;
  /** Chains: sectors around the skull's vertical axis; a sector whose hair reaches `minLength` gets a chain. */
  sectors: number;
  /** Strand distance (m beyond the skull) a sector's hair must reach to get a chain. */
  minLength: number;
  /** Stiffness: natural frequency (Hz) of the spring at the chain's root; the tip runs at `stiffness × tipRatio`. */
  stiffness: number;
  tipRatio: number;
  /** Damping ratio (0.3 settles a long swing within about a second). */
  damping: number;
  /** How far the hair lags behind the head (× the spring response). */
  gain: number;
  /** 0 = keeps its modelled shape when the head tilts, 1 = hangs straight down. */
  gravity: number;
  /** Response to wind and fart gusts (×). */
  wind: number;
  /** Length factor: how much of the strand bends (the first `1 − length` of the chain stays near the root's shape). */
  length: number;
  /** Wobble: `_hairdist` ramp (m) over which the wobble fades in, and its largest offset (m). */
  ramp: readonly [number, number];
  maxWobble: number;
}

const LONG: HairStyleMotion = {
  rig: 'chains', sectors: 8, minLength: 0.06, stiffness: 1.6, tipRatio: 0.6, damping: 0.32, gain: 1, gravity: 0.6,
  wind: 1, length: 1, ramp: [0.01, 0.05], maxWobble: 0.01,
};
const BOB: HairStyleMotion = { ...LONG, minLength: 0.035, stiffness: 2.6, tipRatio: 0.7, damping: 0.4, gain: 0.7, gravity: 0.4, wind: 0.8, length: 0.85 };
const TOUSLED: HairStyleMotion = { ...BOB, minLength: 0.03, stiffness: 3.2, damping: 0.45, gain: 0.5, gravity: 0.25, wind: 0.9, length: 0.7 };
const SHORT: HairStyleMotion = {
  ...LONG, rig: 'wobble', stiffness: 5, tipRatio: 1, damping: 0.5, gain: 0.4, gravity: 0, wind: 0.6, ramp: [0.01, 0.05], maxWobble: 0.008,
};
const VOLUME: HairStyleMotion = { ...SHORT, stiffness: 2.2, damping: 0.35, gain: 0.9, wind: 0.8, ramp: [0.02, 0.12], maxWobble: 0.03 };
const RIGID: HairStyleMotion = { ...SHORT, rig: 'rigid', gain: 0, wind: 0, maxWobble: 0 };

/** By style (manifest id without `hair.`). */
export const STYLE_MOTION: Readonly<Record<string, HairStyleMotion>> = {
  long: LONG,
  long_waves: { ...LONG, stiffness: 1.7, gravity: 0.55 },
  braid: { ...LONG, minLength: 0.08, stiffness: 1.4, damping: 0.3, gain: 1.1, gravity: 0.75, wind: 0.6 },
  ponytail: { ...LONG, minLength: 0.07, stiffness: 1.8, damping: 0.28, gain: 1.2, gravity: 0.7, wind: 0.8 },
  low_ponytail: { ...LONG, minLength: 0.07, stiffness: 1.7, damping: 0.28, gain: 1.15, gravity: 0.7, wind: 0.8 },
  bob: BOB,
  curled_bob: { ...BOB, stiffness: 2.8, gain: 0.65 },
  curly_bob: { ...BOB, stiffness: 3, damping: 0.45, gain: 0.6, gravity: 0.3 },
  tousled: TOUSLED,
  messy: TOUSLED,
  bun: { ...VOLUME, stiffness: 2.4, damping: 0.3, gain: 1, ramp: [0.03, 0.08], maxWobble: 0.025 },
  afro: VOLUME,
  pixie: SHORT,
  short: SHORT,
  side_part: SHORT,
  slicked: { ...SHORT, maxWobble: 0.004 },
  spiky: { ...SHORT, stiffness: 6, maxWobble: 0.006 },
};

const BY_CATEGORY: Readonly<Record<string, HairStyleMotion>> = {
  long: LONG, ponytail: { ...LONG, gain: 1.15, gravity: 0.7 }, medium: BOB, curly: BOB, bun: VOLUME, short: SHORT, buzz: RIGID,
};

/** Motion of a hair style (manifest id `hair.<id>` or bare id); `kind` beard → rigid. */
export function styleMotion(styleId: string | null | undefined, category?: string, kind?: string): HairStyleMotion {
  if (!styleId || kind === 'beard') return RIGID;
  const bare = styleId.startsWith('hair.') ? styleId.slice(5) : styleId;
  if (bare.startsWith('beard')) return RIGID;
  return STYLE_MOTION[bare] ?? (category ? BY_CATEGORY[category] : undefined) ?? SHORT;
}

/** Per-character Hair motion amount (0 = rigid, 1 = natural, 2 = floppy) when the document has none. */
export const DEFAULT_HAIR_MOTION = 1;
export const HAIR_MOTION_RANGE = [0, 2] as const;

export const clampHairMotion = (v: number | undefined): number =>
  Number.isFinite(v) ? Math.min(HAIR_MOTION_RANGE[1], Math.max(HAIR_MOTION_RANGE[0], v as number)) : DEFAULT_HAIR_MOTION;

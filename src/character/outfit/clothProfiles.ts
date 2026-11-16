// How each garment moves (QR9, SPEC §43.9): which spring chains its geometry gets (a ring of chains around the hips
// for skirts, dresses, coat tails and loose hems; dangling chains for swim ties and small pulls), their dynamics, how
// much they hang from the drive bone instead of following the skinned legs, and which joints wrinkle the fabric.
// Values are per garment id (manifest id without `garment.`); swimwear falls back by family. Pure.
import type { WrinkleJoint } from './wrinkles.ts';

export interface RingSpec {
  /** Chains around the vertical axis (≤ the block size of the garment's category). */
  sectors: number;
  /** Chain roots at this joint's rest height plus `offset` (m); vertices above never move. */
  joint: string;
  offset: number;
  /** Shortest chain span (m): shorter sectors stay rigid. */
  minSpan: number;
}

export interface DangleSpec {
  /** Only connected pieces of this `_zone` (2 = ties and strings); absent = any zone. */
  zone?: number;
  /** Pieces larger than this (m, any axis) are strings around the body and stay put. */
  maxExtent: number;
  /** Shortest hanging span (m). */
  minSpan: number;
  /** Only pieces within this distance (m) of the body's midline (|x|); absent = anywhere. */
  midline?: number;
}

export interface ClothProfile {
  ring?: RingSpec;
  dangles?: DangleSpec;
  /** Bone that carries the hanging chain ('root' = the chain root's own skinning). */
  drive: string;
  /** 0 = hangs from the drive bone, 1 = follows the skinned garment (legs); sit/lie correctives raise it to 1. */
  follow: number;
  /** Natural frequency at the root (Hz) and its ratio at the tip. */
  stiffness: number;
  tipRatio: number;
  damping: number;
  /** Spring response (0 = rigid). */
  gain: number;
  /** How strongly segments go back to their modelled elevation after a tilt (0–1). */
  gravity: number;
  /** Response to wind and fart gusts (× chain length per unit). */
  wind: number;
  /** The motion fades in over this share of the chain from its root (the waistband stays put). */
  rootFade: number;
  /** Own proxy capsules the chains collide with. */
  collide: readonly string[];
  /** Joints whose bend wrinkles this garment (QR9 dynamic wrinkles). */
  wrinkles: readonly WrinkleJoint[];
}

const LEGS = ['thigh_l', 'thigh_r', 'shin_l', 'shin_r', 'glute_l', 'glute_r'] as const;
const TORSO = ['pelvis', 'spine', 'belly', 'glute_l', 'glute_r', 'thigh_l', 'thigh_r'] as const;

const STILL: ClothProfile = {
  drive: 'pelvis', follow: 1, stiffness: 2, tipRatio: 1, damping: 0.5, gain: 0, gravity: 0, wind: 0, rootFade: 0.3, collide: [], wrinkles: [],
};

/** A skirt-like ring hanging from the hips. */
const skirt = (over: Partial<Omit<ClothProfile, 'ring'>> & { ring?: Partial<RingSpec> } = {}): ClothProfile => ({
  ...STILL, drive: 'pelvis', follow: 0.2, stiffness: 1.5, tipRatio: 0.8, damping: 0.32, gain: 1, gravity: 0.7, wind: 1,
  rootFade: 0.3, collide: LEGS, wrinkles: [], ...over,
  ring: { sectors: 12, joint: 'thigh_l', offset: 0, minSpan: 0.05, ...over.ring },
});

/** A loose top's hem: short chains from the waist down, carried by the lower spine. */
const hem = (gain: number, wrinkles: readonly WrinkleJoint[], over: Partial<ClothProfile> = {}): ClothProfile => ({
  ...STILL, drive: 'spine_01', follow: 0.55, stiffness: 2.2, tipRatio: 0.9, damping: 0.4, gain, gravity: 0.4, wind: 0.6,
  rootFade: 0.45, collide: TORSO, wrinkles,
  ring: { sectors: 8, joint: 'spine_01', offset: 0, minSpan: 0.06 }, ...over,
});

const ARMS: readonly WrinkleJoint[] = ['elbow_l', 'elbow_r'];
const LEGS_W: readonly WrinkleJoint[] = ['knee_l', 'knee_r', 'hip_l', 'hip_r'];

const PROFILES: Readonly<Record<string, ClothProfile>> = {
  skirt: skirt(),
  dress: skirt({ stiffness: 1.4, wrinkles: ['waist'] }),
  sundress: skirt({ stiffness: 1.2, damping: 0.28, gain: 1.15, wind: 1.2 }),
  coat: skirt({
    drive: 'pelvis', follow: 0.35, stiffness: 1.2, damping: 0.45, gain: 0.7, gravity: 0.8, wind: 0.55, rootFade: 0.3,
    collide: [...LEGS, 'pelvis'], wrinkles: [...ARMS, 'waist'], ring: { joint: 'spine_01', offset: -0.02, minSpan: 0.12 },
  }),
  cardigan: hem(0.6, ARMS, { drive: 'pelvis', follow: 0.4, ring: { sectors: 10, joint: 'spine_01', offset: 0, minSpan: 0.06 } }),
  jacket: hem(0.35, ARMS),
  shirt: hem(0.5, [...ARMS, 'waist']),
  blouse: hem(0.55, ARMS, { ring: { sectors: 8, joint: 'spine_02', offset: 0, minSpan: 0.05 } }),
  hoodie: hem(0.45, [...ARMS, 'waist'], { dangles: { maxExtent: 0.06, minSpan: 0.015, midline: 0.04 } }),
  sweater: hem(0.3, [...ARMS, 'waist']),
  tshirt: hem(0.25, ['waist']),
  polo: hem(0.3, ['waist']),
  tank: hem(0.2, []),
  jeans: { ...STILL, wrinkles: LEGS_W },
  trousers: { ...STILL, wrinkles: LEGS_W },
  sweatpants: { ...STILL, wrinkles: LEGS_W },
  shorts: { ...STILL, wrinkles: ['hip_l', 'hip_r'] },
  jumpsuit: { ...STILL, wrinkles: [...LEGS_W, 'waist'] },
  overalls: { ...STILL, wrinkles: [...LEGS_W, 'waist'] },
};

/** Swim ties: tails and bow loops of `_zone` 2 swing from their knots; strings around the body stay put. */
const TIES: ClothProfile = {
  ...STILL, drive: 'root', follow: 0, stiffness: 2.4, tipRatio: 0.85, damping: 0.25, gain: 1.2, gravity: 0.85, wind: 1.3,
  rootFade: 0.15, collide: ['pelvis', 'glute_l', 'glute_r', 'thigh_l', 'thigh_r', 'chest', 'spine'], wrinkles: [],
  dangles: { zone: 2, maxExtent: 0.08, minSpan: 0.015 },
};

/** The profile of a garment (manifest id with or without `garment.`); garments without motion get a still one. */
export function clothProfile(assetId: string): ClothProfile {
  const id = assetId.startsWith('garment.') ? assetId.slice('garment.'.length) : assetId;
  const known = PROFILES[id];
  if (known) return known;
  if (id === 'swim_skirted') return { ...TIES, ...skirt({ gain: 0.9, ring: { offset: 0.07, minSpan: 0.04 } }), dangles: TIES.dangles, drive: 'pelvis' };
  if (id === 'swim_dress') return { ...TIES, ...skirt({ gain: 1 }), dangles: TIES.dangles, drive: 'pelvis' };
  if (id.startsWith('swim_') || id.startsWith('bikini_') || id === 'swimsuit') return TIES;
  return STILL;
}

/** True when the profile moves anything (rings or dangles with a gain). */
export const profileMoves = (p: ClothProfile): boolean => p.gain > 0 && (!!p.ring || !!p.dangles);

/** Chain blocks per category (global chain index = block base + local index). */
export const CLOTH_BLOCKS = { upper: { base: 0, size: 10 }, lower: { base: 10, size: 12 }, outer: { base: 22, size: 12 } } as const;
export const MAX_CLOTH_CHAINS = 34;

/** The chain block of a garment category, or null (footwear, accessories). */
export function clothBlock(category: string | undefined): { base: number; size: number } | null {
  switch (category) {
    case 'top':
    case 'swim_top':
      return CLOTH_BLOCKS.upper;
    case 'bottom':
    case 'full':
    case 'swim_bottom':
    case 'swim_full':
      return CLOTH_BLOCKS.lower;
    case 'outer':
      return CLOTH_BLOCKS.outer;
    default:
      return null;
  }
}

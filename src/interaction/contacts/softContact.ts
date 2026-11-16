// Soft contact first (SPEC §41, CLIP1 step 1): a shallow overlap where a soft region (glutes, thighs, belly, bust,
// upper arms) is involved is left to FLESH1's contact deformation (dent plus bulge) instead of moving the body. Soft
// against soft compresses both sides (half the depth each), soft against rigid only the soft side. Only obstacles that
// FLESH1 actually presses with count: other characters' bodies and hands, the floor and the surface the character is
// attached to. Anything else (another prop, a wall) is corrected geometrically. Pure.

/** Deepest overlap left to the flesh (m at height 1): soft against soft, soft against rigid. */
export const SOFT_SOFT_LIMIT = 0.04;
export const SOFT_RIGID_LIMIT = 0.03;
/** Overlaps shallower than this are resting contacts (a seated body sinks 1 cm into the cushion, §8.3). */
export const CONTACT_TOLERANCE = 0.012;

export interface SoftSplit {
  /** Depth this side's flesh takes (m). */
  self: number;
  /** Depth the other side's flesh takes (m). */
  other: number;
  /** True when the flesh takes the whole overlap: nothing needs to move. */
  absorbed: boolean;
}

/**
 * How an overlap of `depth` splits between two sides. `pressable`: the obstacle is one FLESH1 dents against (a body,
 * a hand, the floor, the attachment surface). `scale`: the body's height factor.
 */
export function softSplit(selfSoft: boolean, otherSoft: boolean, depth: number, pressable: boolean, scale = 1): SoftSplit {
  if (!pressable || depth <= 0 || (!selfSoft && !otherSoft)) return { self: 0, other: 0, absorbed: false };
  if (selfSoft && otherSoft) {
    const ok = depth <= SOFT_SOFT_LIMIT * scale;
    return { self: ok ? depth / 2 : 0, other: ok ? depth / 2 : 0, absorbed: ok };
  }
  const ok = depth <= SOFT_RIGID_LIMIT * scale;
  if (!ok) return { self: 0, other: 0, absorbed: false };
  return selfSoft ? { self: depth, other: 0, absorbed: true } : { self: 0, other: depth, absorbed: true };
}

/** True when an overlap is only a resting contact. */
export const isResting = (depth: number, scale = 1): boolean => depth <= CONTACT_TOLERANCE * scale;

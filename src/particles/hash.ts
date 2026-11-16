// Seeded per-particle randomness (SPEC §22.1): a pure integer hash of (seed, index, channel), so every particle's
// spawn delay, direction, speed, size, rotation and palette pick is the same on every frame, scrub order and machine.

/** 32-bit integer mix (murmur3 finalizer). */
function mix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** A uniform value in [0, 1) for (seed, index, channel). */
export function hash01(seed: number, index: number, channel: number): number {
  let h = mix32((seed | 0) ^ 0x9e3779b9);
  h = mix32(h ^ Math.imul(index | 0, 0x27d4eb2f));
  h = mix32(h ^ Math.imul(channel | 0, 0x165667b1));
  return h / 4294967296;
}

/** A uniform value in [−1, 1). */
export const hashSigned = (seed: number, index: number, channel: number): number => hash01(seed, index, channel) * 2 - 1;

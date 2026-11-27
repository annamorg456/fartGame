// Seeded randomness for the game rules (mulberry32): the same seed gives the same draws, so rules can be tested.

export type Rand = () => number;

export function rand(seed: number): Rand {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed from a string and numbers (stable across runs). */
export function seedOf(...parts: Array<string | number>): number {
  let h = 2166136261;
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A weighted pick: [item, weight] rows (weights ≤ 0 never picked); null when nothing can be picked. */
export function weighted<T>(rows: ReadonlyArray<readonly [T, number]>, r: Rand): T | null {
  const total = rows.reduce((s, [, w]) => s + Math.max(0, w), 0);
  if (total <= 0) return null;
  let x = r() * total;
  for (const [item, w] of rows) {
    if (w <= 0) continue;
    x -= w;
    if (x <= 0) return item;
  }
  return rows.findLast(([, w]) => w > 0)?.[0] ?? null;
}

export function between(r: Rand, min: number, max: number): number {
  return min + r() * (max - min);
}

// Tucked edges (SPEC §44.2, BLQ2): a tucked side (left, right) or foot end is pinned tight down the mattress side
// into the seam under it, so the blanket lies like a made bed; the part that is folded back at the head (cover < 1)
// stays free. A side lift or a hand on that side pulls it out (the caller scales the side's weight). Pure.
import { coverSlide, foldLength } from '../shape.ts';
import type { BedSupport } from '../model.ts';

export interface TuckSides {
  l: boolean;
  r: boolean;
  foot: boolean;
}

export const NO_TUCK: TuckSides = { l: false, r: false, foot: false };

export const anyTuck = (t: TuckSides | undefined): boolean => !!t && (t.l || t.r || t.foot);

/** Pin weight of a tucked particle well past the edge, and the cloth distance past the edge where it starts / is full. */
export const TUCK_WEIGHT = 1.4;
const TUCK_FROM = 0.03;
const TUCK_FULL = 0.12;
/** Depth of the mattress side the tucked cloth goes down (the seam under it is at top − this). */
export const MATTRESS_DEPTH = 0.22;

const ramp = (d: number): number => {
  const u = Math.min(1, Math.max(0, (d - TUCK_FROM) / (TUCK_FULL - TUCK_FROM)));
  return u * u * (3 - 2 * u);
};

export interface TuckGrid {
  na: number;
  nw: number;
  /** Cloth length (head hem → foot hem) and width (m). */
  length: number;
  width: number;
}

/**
 * Tuck pins for one frame: for each particle of a tucked edge, its weight (into `weight`, max with what is there,
 * scaled by `scale.l / r / foot` for lifted sides) and its target (into `target`). `cover` places the fold line; the
 * gap from the mattress (`margin`) keeps the targets out of the colliders. Returns the number of pinned particles.
 */
export function tuckPins(s: BedSupport, grid: TuckGrid, tuck: TuckSides, cover: number, margin: number,
  scale: { l: number; r: number; foot: number }, weight: Float64Array, target: Float64Array): number {
  if (!anyTuck(tuck)) return 0;
  const hw = s.width / 2;
  const footZ = s.centerZ + s.length / 2;
  const bottom = Math.max(0.05, s.top - (s.kind === 'couch' ? 0.12 : MATTRESS_DEPTH));
  const slide = cover > 1 ? coverSlide(s, cover) : 0;
  // The base layer starts past the fold line (the flap folded back toward the foot lies on top of it).
  const baseFrom = cover < 1 ? foldLength(s, cover) + 0.05 : 0;
  const { na, nw, length, width } = grid;
  let count = 0;
  for (let i = 0; i <= na; i++) {
    const a = (i / na) * length;
    if (a < baseFrom) continue;
    const z = s.coverHeadZ - slide + a;
    for (let j = 0; j <= nw; j++) {
      const w = (j / nw - 0.5) * width;
      const dl = tuck.l && w > hw ? w - hw : 0;
      const dr = tuck.r && w < -hw ? -hw - w : 0;
      const df = tuck.foot && z > footZ ? z - footZ : 0;
      const k = Math.max(ramp(dl) * scale.l, ramp(dr) * scale.r, ramp(df) * scale.foot) * TUCK_WEIGHT;
      if (k <= 0) continue;
      const p = i * (nw + 1) + j;
      if (k > weight[p]!) weight[p] = k;
      const d = Math.max(dl, dr, df);
      // Down the side (cloth length past the edge, less the rounded edge), then held in the seam under the mattress.
      const y = Math.max(bottom + margin * 0.5, s.top + margin - Math.max(0, d - 0.03));
      const tx = dl > 0 ? hw + margin : dr > 0 ? -hw - margin : Math.min(hw + margin, Math.max(-hw - margin, w));
      const tz = df > 0 ? footZ + margin : Math.min(z, footZ + margin);
      target[p * 3] = tx;
      target[p * 3 + 1] = y;
      target[p * 3 + 2] = tz;
      count++;
    }
  }
  return count;
}

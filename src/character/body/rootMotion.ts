// Pelvis translation for clips (SPEC §5.3, B1 refinement). The temporary B1/B5 idle stores absolute pelvis
// positions for the base body. Body morphs move the pelvis rest (leg length), so the track is rewritten per
// character as a displacement from the base rest, added to the corrected rest and scaled by the leg-length ratio.

export type Vec3 = readonly [number, number, number];

/** Writes `out[i] = corrected + (source[i] - base) × ratio`, ratio = corrected height / base height. */
export function adjustRootTrack(source: ArrayLike<number>, out: { [i: number]: number; length: number }, base: Vec3, corrected: Vec3): void {
  const ratio = Math.abs(base[1]) > 1e-6 ? corrected[1] / base[1] : 1;
  for (let i = 0; i + 2 < source.length && i + 2 < out.length; i += 3) {
    out[i] = corrected[0] + (source[i]! - base[0]) * ratio;
    out[i + 1] = corrected[1] + (source[i + 1]! - base[1]) * ratio;
    out[i + 2] = corrected[2] + (source[i + 2]! - base[2]) * ratio;
  }
}

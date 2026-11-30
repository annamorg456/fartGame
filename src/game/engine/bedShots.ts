// The lenses of bedtime's cut scenes (scene/bedtimeScenes.ts; house metres, vertical field of view in degrees): which is on
// air from which scene second, and where a moving one goes (the pan from her face to her hips: "your pillow is this one").
// With Bare she lies on her stomach or stands in free roam's clothes: every lens is at her face, above her or beside her.
// Pure data.
import type { BedtimeName } from '../scene/bedtimeScenes.ts';

export interface BedLens {
  eye: readonly [number, number, number];
  target: readonly [number, number, number];
  fov: number;
}

export interface BedShot extends BedLens {
  /** Scene seconds. */
  at: number;
  /** Where it has gone by `over` seconds later. */
  to?: BedLens & { over: number };
}

/** Looks used more than once. */
export const BED_LOOKS = {
  wide: { eye: [1.9, 1.7, 1.75], target: [-0.45, 0.66, 2.9], fov: 46 },
  herFace: { eye: [-0.95, 0.98, 3.75], target: [-1.24, 0.84, 2.54], fov: 26 },
  /** Her face over him lying beside her. */
  herFaceOver: { eye: [-0.72, 1.28, 3.5], target: [-1.24, 0.84, 2.5], fov: 32 },
  /** Her face, and his in her behind it. */
  both: { eye: [-0.95, 1.2, 4.05], target: [-0.88, 0.8, 2.55], fov: 36 },
  foot: { eye: [1.5, 1.3, 2.9], target: [-0.4, 0.75, 2.75], fov: 42 },
  side: { eye: [-0.3, 1.35, 4.5], target: [-0.5, 0.75, 2.8], fov: 44 },
  bump: { eye: [1.9, 1.75, 2.3], target: [-0.5, 0.68, 3.0], fov: 44 },
  seat: { eye: [-0.16, 1.12, 3.45], target: [-0.5, 0.78, 2.5], fov: 34 },
  tight: { eye: [-0.1, 1.0, 1.95], target: [-0.46, 0.84, 2.56], fov: 28 },
  profile: { eye: [-0.35, 1.02, 1.4], target: [-0.44, 0.82, 2.6], fov: 36 },
} as const satisfies Record<string, BedLens>;

const shot = (at: number, look: BedLens, to?: BedLens & { over: number }): BedShot => ({ at, ...look, ...(to ? { to } : {}) });

export const BED_SHOTS: Readonly<Record<BedtimeName, readonly BedShot[]>> = {
  ask: [
    shot(0, { eye: [3.25, 1.5, 1.65], target: [1.65, 1.2, 2.75], fov: 46 }, { eye: [3.1, 1.5, 1.75], target: [1.65, 1.2, 2.75], fov: 44, over: 4 }),
    shot(3.4, { eye: [2.35, 1.6, 2.7], target: [1.35, 1.54, 2.45], fov: 32 }),
  ],
  charger: [shot(0, BED_LOOKS.wide), shot(1.9, BED_LOOKS.herFaceOver, { ...BED_LOOKS.herFaceOver, fov: 28, over: 6 })],
  crawl: [shot(0, BED_LOOKS.herFace), shot(1.9, BED_LOOKS.bump), shot(4.2, BED_LOOKS.herFace)],
  pillow_in: [
    shot(0, BED_LOOKS.herFace), shot(1.7, BED_LOOKS.side), shot(4.2, BED_LOOKS.herFaceOver),
    // The pan: her face, along her back, her hips.
    shot(5.6, BED_LOOKS.herFaceOver, { ...BED_LOOKS.seat, over: 1.5 }),
    shot(8.2, BED_LOOKS.herFaceOver), shot(10.4, BED_LOOKS.seat),
  ],
  pillow_down: [shot(0, BED_LOOKS.profile), shot(3.2, BED_LOOKS.both), shot(6.4, BED_LOOKS.tight), shot(9.2, BED_LOOKS.herFace), shot(10.9, BED_LOOKS.foot)],
};

const mix = (a: readonly [number, number, number], b: readonly [number, number, number], k: number): [number, number, number] =>
  [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** The lens on air at scene second `t`. */
export function lensAt(shots: readonly BedShot[], t: number): BedLens {
  let on = shots[0]!;
  for (const s of shots) if (s.at <= t + 1e-6) on = s;
  if (!on.to) return on;
  const raw = Math.min(1, Math.max(0, (t - on.at) / on.to.over));
  const k = raw * raw * (3 - 2 * raw);
  return { eye: mix(on.eye, on.to.eye, k), target: mix(on.target, on.to.target, k), fov: on.fov + (on.to.fov - on.fov) * k };
}

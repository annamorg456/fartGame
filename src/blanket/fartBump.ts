// "Fart under the blanket" (SPEC §28.1 item 7, BL1 nice-to-have): a time-enveloped Gaussian bump added to the
// heightfield at the farter's hips: inflate 0.3 s, hold, deflate 1.5 s. Pure.

export const BUMP_INFLATE = 0.3;
export const BUMP_HOLD = 0.35;
export const BUMP_DEFLATE = 1.5;
/** Bump height (m) and width (Gaussian sigma, m) at size 1. */
const BUMP_HEIGHT = 0.14;
const BUMP_SIGMA = 0.17;

/** 0 → 1 → 0 over the bump's life; `dt` = seconds since the event. */
export function bumpEnvelope(dt: number): number {
  if (!(dt >= 0)) return 0;
  if (dt < BUMP_INFLATE) {
    const x = dt / BUMP_INFLATE;
    return 1 - (1 - x) * (1 - x);
  }
  if (dt < BUMP_INFLATE + BUMP_HOLD) return 1;
  const x = (dt - BUMP_INFLATE - BUMP_HOLD) / BUMP_DEFLATE;
  if (x >= 1) return 0;
  return (1 - x) * (1 - x) * (1 + 2 * x);
}

export const BUMP_LIFE = BUMP_INFLATE + BUMP_HOLD + BUMP_DEFLATE;

/** The bump of a fart `dt` seconds old at bed-space hips (x, z), scaled by the event's size; null when over. */
export function fartBump(x: number, z: number, dt: number, sizeScale = 1): { x: number; z: number; sigma: number; height: number } | null {
  const e = bumpEnvelope(dt);
  if (e <= 0) return null;
  const size = Math.sqrt(Math.min(4, Math.max(0.25, sizeScale)));
  return { x, z, sigma: BUMP_SIGMA * size, height: BUMP_HEIGHT * size * e };
}

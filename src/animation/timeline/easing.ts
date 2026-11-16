// Per-key easing (SPEC §11.3, §25.5): shapes the segment leaving a key. "Smooth" is the default cubic in-out;
// "Ease in-out" is the gentler sine in-out, so the two read differently. The ease amount (0–1) blends linear and eased.
import type { Easing } from './model.ts';

const clamp01 = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u);

export function easeCurve(easing: Easing, u: number): number {
  const x = clamp01(u);
  switch (easing) {
    case 'linear': return x;
    case 'easeIn': return x * x * x;
    case 'easeOut': return 1 - (1 - x) ** 3;
    case 'easeInOut': return 0.5 - Math.cos(Math.PI * x) / 2;
    case 'smooth': return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  }
}

/** Eased progress of a segment: `amount` 1 = the full curve, 0 = linear. */
export function ease(easing: Easing, u: number, amount = 1): number {
  const x = clamp01(u);
  const a = Number.isFinite(amount) ? clamp01(amount) : 1;
  return x + (easeCurve(easing, x) - x) * a;
}

/** Smoothstep used for block blend ramps (symmetric: ramp(1 - u) = 1 - ramp(u)). */
export const ramp = (u: number): number => {
  const x = clamp01(u);
  return x * x * (3 - 2 * x);
};

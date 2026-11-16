// FIR weights of the windowed spring filter (PERF7, SPEC §45.7). The offset at the end of a window that starts at rest
// is linear in the window's samples (secondaryMotion.ts springOffset1: a damped oscillator driven by the second
// difference of the samples), so it is a dot product with weights that depend only on the dynamics and the window:
//   offset = Σ w[j] · (s[j] − s[0])
// (the weights sum to zero: a still anchor gives exactly 0). About 20–30 multiply-adds per axis instead of the 4-substep
// integration of every interval; the same math up to the last bits, on every path (editor and renders). Pure.

export interface SpringShape {
  /** Natural frequency (Hz). */
  freq: number;
  /** Damping ratio. */
  damping: number;
}

/** Euler substeps per interval (as springOffset1). */
export const SPRING_SUBSTEPS = 4;

const cache = new Map<string, Float64Array>();

/**
 * Weights over `samples` samples spaced `h` seconds (oldest first) for one spring: the response at the last sample to
 * each sample, by superposition of the unit-acceleration responses of springOffset1's integrator. Cached.
 */
export function springWeights(samples: number, h: number, dyn: SpringShape): Float64Array {
  const key = `${samples}|${h}|${dyn.freq}|${dyn.damping}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const intervals = Math.max(0, samples - 1);
  const w = 2 * Math.PI * dyn.freq;
  const c = 2 * dyn.damping * w;
  const k = w * w;
  const dt = h / SPRING_SUBSTEPS;
  const out = new Float64Array(Math.max(0, samples));
  // Interval 0 has no acceleration (the window starts at rest); interval i's is (s[i+1] − 2 s[i] + s[i−1]) / h².
  for (let i = 1; i < intervals; i++) {
    let e = 0;
    let v = 0;
    for (let m = i; m < intervals; m++) {
      const a = m === i ? 1 : 0;
      for (let s = 0; s < SPRING_SUBSTEPS; s++) {
        v += (-k * e - c * v - a) * dt;
        e += v * dt;
      }
    }
    const g = e / (h * h);
    out[i + 1]! += g;
    out[i]! -= 2 * g;
    out[i - 1]! += g;
  }
  cache.set(key, out);
  return out;
}

/** Σ w[j] · (window[j][offset] − window[0][offset]) over the window (one axis of one region or node). */
export function applyWeights(weights: Float64Array, window: readonly Float32Array[], offset: number): number {
  const ref = window[0]![offset]!;
  let e = 0;
  for (let j = 1; j < weights.length; j++) e += weights[j]! * (window[j]![offset]! - ref);
  return e;
}

// Stink lines (SPEC §22.3): a separate effect of 3–6 wavy ribbons rising from the emitter. Each line repeats a rise
// cycle (its period between the min and max "lifetime") while the emitter is active; every cycle starts at a new
// seeded spot inside the spread radius. The per-line state at t is computed here (pure; a handful of lines), the
// wobble and the ribbon shape in the vertex shader (shaders.ts).
import type { EmitterSpec } from './params.ts';
import { hash01 } from './hash.ts';
import { opacityAt } from './palettes.ts';
import { particleCount } from './schedule.ts';

export const LINE_SEGMENTS = 24;

export interface LineState {
  visible: boolean;
  /** Offset of the line's foot from the emitter, meters (x, z). */
  offset: [number, number];
  /** Seconds into the current cycle. */
  age: number;
  period: number;
  /** Seeded wobble phase of the cycle, radians. */
  phase: number;
  opacity: number;
}

/** State of line `i` at scene time t. */
export function lineAt(spec: EmitterSpec, i: number, t: number): LineState {
  const { params: p, mode, start, seed } = spec;
  const n = particleCount(p, mode);
  const period = Math.max(0.1, p.lifetimeMin + (p.lifetimeMax - p.lifetimeMin) * hash01(seed, i, 1));
  const first = start + (i / n) * period + hash01(seed, i, 2) * 0.25 * period;
  const emitEnd = mode.type === 'continuous' ? start + mode.duration : first;
  const x = (t - first) / period;
  const cycle = Math.floor(x);
  const cycleStart = first + cycle * period;
  const hidden: LineState = { visible: false, offset: [0, 0], age: 0, period, phase: 0, opacity: 0 };
  if (cycle < 0 || cycleStart > emitEnd + 1e-9) return hidden;
  const age = t - cycleStart;
  const key = i * 1009 + cycle;
  const angle = hash01(seed, key, 3) * Math.PI * 2;
  const r = p.spread * spec.sizeScale * Math.sqrt(hash01(seed, key, 4));
  const opacity = opacityAt(age / period, p.opacity, p.fadeIn, p.fadeOut);
  return {
    visible: opacity > 0, offset: [Math.cos(angle) * r, Math.sin(angle) * r], age, period,
    phase: hash01(seed, key, 5) * Math.PI * 2, opacity,
  };
}

/** Every line's state at t. */
export function linesAt(spec: EmitterSpec, t: number): LineState[] {
  const n = particleCount(spec.params, spec.mode);
  return Array.from({ length: n }, (_, i) => lineAt(spec, i, t));
}

/** The ribbon strip: (LINE_SEGMENTS + 1) × 2 vertices with (along, across) in [0, 1]², and its triangle indices. */
export function ribbonStrip(segments = LINE_SEGMENTS): { uv: Float32Array; index: Uint16Array } {
  const uv = new Float32Array((segments + 1) * 2 * 2);
  const index = new Uint16Array(segments * 6);
  for (let s = 0; s <= segments; s++) {
    for (let side = 0; side < 2; side++) {
      const k = (s * 2 + side) * 2;
      uv[k] = s / segments;
      uv[k + 1] = side;
    }
    if (s < segments) {
      const a = s * 2;
      index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], s * 6);
    }
  }
  return { uv, index };
}

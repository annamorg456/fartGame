// Cloth bake diagnostics (SPEC §44.1, BLQ1; review tools and the dev hook): how close the baked cloth comes to the body
// proxies. Pure.
import { CAPSULE_FLOATS, CAPSULE_SLOTS, type BakeInputs } from './inputs.ts';

export interface Clearance {
  /** Smallest distance (m) from a particle to a capsule surface; negative = the particle is inside a body proxy. */
  min: number;
  particle: number;
  slot: number;
  /** Particles inside a proxy. */
  inside: number;
}

/** Clearance of the cloth `positions` (3 floats per particle) from frame f's capsules. */
export function clearance(positions: Float32Array, inputs: BakeInputs, f: number): Clearance {
  const out: Clearance = { min: Infinity, particle: -1, slot: -1, inside: 0 };
  const caps = inputs.capsules;
  const base = f * CAPSULE_SLOTS * CAPSULE_FLOATS;
  const n = positions.length / 3;
  for (let p = 0; p < n; p++) {
    const x = positions[p * 3]!;
    const y = positions[p * 3 + 1]!;
    const z = positions[p * 3 + 2]!;
    let inside = false;
    for (let k = 0; k < CAPSULE_SLOTS; k++) {
      const o = base + k * CAPSULE_FLOATS;
      const r = caps[o + 6]!;
      if (!(r > 0)) continue;
      const ax = caps[o]!;
      const ay = caps[o + 1]!;
      const az = caps[o + 2]!;
      const ex = caps[o + 3]! - ax;
      const ey = caps[o + 4]! - ay;
      const ez = caps[o + 5]! - az;
      const ee = ex * ex + ey * ey + ez * ez;
      let t = ee > 1e-12 ? ((x - ax) * ex + (y - ay) * ey + (z - az) * ez) / ee : 0;
      t = Math.min(1, Math.max(0, t));
      const d = Math.hypot(x - ax - ex * t, y - ay - ey * t, z - az - ez * t) - r;
      if (d < 0) inside = true;
      if (d < out.min) {
        out.min = d;
        out.particle = p;
        out.slot = k;
      }
    }
    if (inside) out.inside++;
  }
  return out;
}

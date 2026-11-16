// Conservative world bounds of an analytic particle cloud (PERF3, SPEC §45.3): the editor's soft-particle depth only
// runs while a cloud is on screen. The particles move on the GPU (shaders.ts), so the bound covers every particle's
// whole life: its origin plus the farthest it can travel (initial speed × life, gravity's ½·g·life², the turbulence
// amplitude, half the quad diagonal) and a margin for repulsors, the floor clamp and confinement. Pure.
import type { ParticleBuffers } from './engine.ts';

/** Extra reach for what the analytic motion does not cover (repulsors push up to about their radius). */
export const BOUNDS_MARGIN = 1;

export interface CloudBounds {
  center: [number, number, number];
  radius: number;
}

/** Pure: a sphere holding every particle of the buffers at any time, or null with no particles. */
export function cloudBounds(b: ParticleBuffers, gravity: number, turbulence: number): CloudBounds | null {
  if (b.count <= 0) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const g = Math.abs(gravity);
  const turb = Math.abs(turbulence) * Math.sqrt(3);
  for (let i = 0; i < b.count; i++) {
    const life = Math.max(0, b.life[i] ?? 0);
    const vx = b.velocity[i * 3] ?? 0, vy = b.velocity[i * 3 + 1] ?? 0, vz = b.velocity[i * 3 + 2] ?? 0;
    const size = Math.max(Math.abs(b.size[i * 2] ?? 0), Math.abs(b.size[i * 2 + 1] ?? 0));
    // The shader's turbulence: amp = turbulence · a^0.75 / 1.5 per axis, times at most 1.5 (two sines).
    const reach = Math.hypot(vx, vy, vz) * life + 0.5 * g * life * life + turb * life ** 0.75 + size * 0.71;
    const x = b.origin[i * 3] ?? 0, y = b.origin[i * 3 + 1] ?? 0, z = b.origin[i * 3 + 2] ?? 0;
    if (x - reach < minX) minX = x - reach;
    if (y - reach < minY) minY = y - reach;
    if (z - reach < minZ) minZ = z - reach;
    if (x + reach > maxX) maxX = x + reach;
    if (y + reach > maxY) maxY = y + reach;
    if (z + reach > maxZ) maxZ = z + reach;
  }
  const center: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + BOUNDS_MARGIN;
  return Number.isFinite(radius) ? { center, radius } : null;
}

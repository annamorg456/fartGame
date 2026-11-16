// Where new items land when added from the Library (before drag-and-drop placement in B12).
import type { Vec3 } from '../document/types.ts';

const round = (v: number): number => Math.round(v * 100) / 100;

/**
 * First free floor spot, searched on rings of `spacing` around the origin, so new props do not land inside
 * each other. "Free" means no existing item within 75% of the spacing (measured on the floor plane).
 */
export function freeSpot(existing: readonly Vec3[], spacing = 0.8): Vec3 {
  const free = (p: Vec3) => existing.every((e) => Math.hypot(e[0] - p[0], e[2] - p[2]) >= spacing * 0.75);
  if (free([0, 0, 0])) return [0, 0, 0];
  for (let ring = 1; ring < 20; ring++) {
    const steps = ring * 6;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const p: Vec3 = [round(Math.cos(angle) * ring * spacing), 0, round(Math.sin(angle) * ring * spacing)];
      if (free(p)) return p;
    }
  }
  return [0, 0, 0];
}

// The top of a body lying on its back, from the hips to the lower chest (follow-up #44): where hands resting on the
// belly lie. The proxy's abdomen capsule ('spine') sits 2–5 cm below the pelvis → neck joint line, toward the back, so
// its top is 2–7 cm under the morphed mesh (heavy Tony's hands and forearms 4–6 cm into his belly in bed). Measured on
// lying bodies from weight 0.1 to 0.9: the top lies about one abdomen radius above the pelvis → neck line from the
// hips to 60% of the way to the neck, and stays nearly as high 7 cm to either side (an ellipse 1.4 radii wide). Pure.
import type { Vec3 } from './support.ts';
import type { ThighPoint } from './thighSurface.ts';

/** Where along the pelvis → neck line the belly surface reaches (0 pelvis … 1 neck). */
export const BELLY_SPAN: readonly [number, number] = [0.02, 0.62];
/** Half the belly's width across the line (× the abdomen radius). */
export const BELLY_HALF_WIDTH = 1.4;

/**
 * The top of a lying body's belly straight above or below (x, z) (y up), or null outside it (past the hips or the lower
 * chest, or beside the body). `radius` = the proxy's abdomen ('spine') capsule radius.
 */
export function bellySurfaceAt(pelvis: Vec3, neck: Vec3, radius: number, x: number, z: number): ThighPoint | null {
  const dx = neck[0] - pelvis[0];
  const dz = neck[2] - pelvis[2];
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-8 || radius <= 0) return null;
  const k = ((x - pelvis[0]) * dx + (z - pelvis[2]) * dz) / l2;
  if (k < BELLY_SPAN[0] || k > BELLY_SPAN[1]) return null;
  const l = Math.sqrt(l2);
  const across = ((x - pelvis[0]) * -dz + (z - pelvis[2]) * dx) / l;
  const width = BELLY_HALF_WIDTH * radius;
  if (Math.abs(across) >= width) return null;
  const u = across / width;
  const root = Math.sqrt(1 - u * u);
  const line = pelvis[1] + (neck[1] - pelvis[1]) * k;
  const slope = Math.max(-1.5, Math.min(1.5, (-radius * u) / (width * Math.max(root, 1e-3))));
  const side: Vec3 = [-dz / l, 0, dx / l];
  const n: Vec3 = [-slope * side[0], 1, -slope * side[2]];
  const nl = Math.hypot(n[0], n[1], n[2]);
  return { y: line + radius * root, normal: [n[0] / nl, n[1] / nl, n[2] / nl], k, across };
}

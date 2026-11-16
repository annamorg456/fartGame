// The top surface of a thigh that lies roughly level (seated, kneeling with a knee up), follow-up #44. The proxy capsule
// (hip joint → knee joint, its radius) sits inside the flesh: the morphed meshes of 22 seated bodies put the top of the
// thigh 1.2–2 radii above the hip–knee line at 40% of the way to the knee, about 3 cm over the capsule's top, so lap
// hands IK'd onto the capsule ended 2–10 cm inside the thigh. Measured (vertical height above the line, 2 cm inward):
// top(0.4) ≈ 0.5·r + 0.075·s (within ±1 cm from weight −0.6 to 0.9), falling off toward the hip crease and the knee
// (PROFILE), and across the thigh like an ellipse 1.15·r wide each side of the line. Pure.
import type { Vec3 } from './support.ts';

/**
 * Height of the top relative to its 40% value, at k of the way hip → knee (measured; linear in between). Toward the
 * knee the lower of the seated (0.71 / 0.5) and kneeling (0.66 / 0.42) readings: a hand there cups the knee.
 */
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.1, 0.74], [0.2, 0.84], [0.3, 0.94], [0.4, 1], [0.5, 0.98], [0.6, 0.91], [0.8, 0.66], [1, 0.42],
];
/** Half the thigh's width across the line (× the capsule radius). */
export const THIGH_HALF_WIDTH = 1.15;
/** Steepest side slope a surface normal keeps (a hand never lies on a near-vertical side). */
const MAX_SLOPE = 1.5;

/** Height (m) of a level thigh's top above its hip–knee line at k (0 hip … 1 knee); `radius` = the proxy's, `scale` = height/1.7. */
export function thighTop(k: number, radius: number, scale: number): number {
  const at = Math.min(1, Math.max(PROFILE[0]?.[0] ?? 0, k));
  let f = 1;
  for (let i = 1; i < PROFILE.length; i++) {
    const [k1, f1] = PROFILE[i] ?? [1, 1];
    const [k0, f0] = PROFILE[i - 1] ?? [0, 1];
    if (at <= k1) {
      f = f0 + ((f1 - f0) * (at - k0)) / (k1 - k0 || 1);
      break;
    }
  }
  return (0.5 * radius + 0.075 * scale) * f;
}

export interface ThighPoint {
  /** Surface height (same frame as the input; y up). */
  y: number;
  /** Outward unit normal there. */
  normal: Vec3;
  /** Where along the thigh (0 hip … 1 knee) and how far across it (m, horizontal, signed toward +left of hip → knee). */
  k: number;
  across: number;
}

/**
 * The top surface of a level thigh straight above or below (x, z), or null when the point is not over the thigh (past
 * the hip crease or the knee, or beside it). y-up frame (seat space or world).
 */
export function thighSurfaceAt(hip: Vec3, knee: Vec3, radius: number, scale: number, x: number, z: number): ThighPoint | null {
  const dx = knee[0] - hip[0];
  const dz = knee[2] - hip[2];
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-8) return null;
  const k = ((x - hip[0]) * dx + (z - hip[2]) * dz) / l2;
  if (k < 0.05 || k > 1.08) return null;
  const l = Math.sqrt(l2);
  // Across: + toward the side of (-dz, dx) (left of the hip → knee direction seen from above).
  const across = ((x - hip[0]) * -dz + (z - hip[2]) * dx) / l;
  const width = THIGH_HALF_WIDTH * radius;
  if (Math.abs(across) >= width) return null;
  const top = thighTop(k, radius, scale);
  const u = across / width;
  const root = Math.sqrt(1 - u * u);
  const line = hip[1] + (knee[1] - hip[1]) * Math.min(1, Math.max(0, k));
  // Slope across the ellipse (dy/d across), capped.
  const slope = Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, (-top * u) / (width * Math.max(root, 1e-3))));
  const side: Vec3 = [-dz / l, 0, dx / l];
  const n: Vec3 = [-slope * side[0], 1, -slope * side[2]];
  const nl = Math.hypot(n[0], n[1], n[2]);
  return { y: line + top * root, normal: [n[0] / nl, n[1] / nl, n[2] / nl], k, across };
}

/** True when a thigh lies level enough for a hand to rest on its top (its rise under `maxRise` of its length). */
export function thighIsLevel(hip: Vec3, knee: Vec3, maxRise = 0.6): boolean {
  const d: Vec3 = [knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  return l > 1e-6 && Math.abs(d[1]) / l < maxRise;
}

// Default facing of an auto attachment (SPEC §33.3, ATT2): away from the target's back when its metadata declares a
// front (chairs, bean bag, microwave, washing machine), otherwise toward the active camera; always projected onto the
// surface plane, so the forward axis is perpendicular to the frame's up. Lean faces away from the surface it leans on.
// Pure vector math (world space).
type Vec3 = [number, number, number];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clean = (v: number): number => (Object.is(v, -0) ? 0 : v);
const neg = (v: Vec3): Vec3 => [clean(-v[0]), clean(-v[1]), clean(-v[2])];

/** `v` with its component along the unit `up` removed, normalized; null when (nearly) parallel to `up`. */
export function projectOnPlane(v: Vec3, up: Vec3): Vec3 | null {
  const d = dot(v, up);
  const p: Vec3 = [v[0] - up[0] * d, v[1] - up[1] * d, v[2] - up[2] * d];
  const l = Math.hypot(p[0], p[1], p[2]);
  return l > 1e-6 ? [clean(p[0] / l), clean(p[1] / l), clean(p[2] / l)] : null;
}

export interface FacingInput {
  /** The frame's up (unit). */
  up: Vec3;
  /** The target's declared front in world (the way a sitter faces), or null. */
  front: Vec3 | null;
  /** Direction from the attach point toward the camera, or null. */
  toCamera: Vec3 | null;
}

/** The frame's forward: the declared front, else toward the camera, else world +Z (then +X), on the surface plane. */
export function defaultFacing(input: FacingInput): Vec3 {
  for (const candidate of [input.front, input.toCamera, [0, 0, 1] as Vec3, [1, 0, 0] as Vec3]) {
    if (!candidate) continue;
    const projected = projectOnPlane(candidate, input.up);
    if (projected) return projected;
  }
  return [0, 0, 1];
}

/**
 * Lean: the back goes against the surface and the character faces away from it. The horizontal part of the surface
 * normal, oriented toward `away` (the side the character comes from); `away` itself when the normal is vertical.
 */
export function leanFacing(normal: Vec3, away: Vec3): Vec3 {
  const up: Vec3 = [0, 1, 0];
  const n = projectOnPlane(normal, up);
  const a = projectOnPlane(away, up);
  if (!n) return a ?? [0, 0, 1];
  if (a && dot(n, a) < 0) return neg(n);
  return n;
}

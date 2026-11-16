// The palm frame of a hand from its joints (follow-up #44): the palm's outward normal is perpendicular to the knuckle
// line (index → pinky knuckles) and to the metacarpals (wrist → middle knuckle), on the side the fingers curl to. The
// side convention: for a left hand (knuckle − wrist) × (index − pinky) points out of the palm, for a right hand the
// reverse (a mirror flips the cross product). It replaces the runtime's palm axis, which the finger rig derives from
// the grip overlay's knuckle curl: that overlay bends the left index and middle knuckles toward the back of the hand,
// so the left palm axis pointed about 155° off and every wrist alignment rolled the left hand pinky-down. Pure.
export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 | null => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : null;
};

/** The joints that span a palm (world or any common frame). */
export interface PalmJoints {
  wrist: Vec3;
  /** The middle finger's first joint (the knuckle). */
  middle: Vec3;
  index: Vec3;
  pinky: Vec3;
}

/**
 * The palm's outward unit normal of a hand, or null when the joints are degenerate. With finger `tips` (points of the
 * fingers past the knuckles), the normal of the plane a resting hand touches a surface with instead: through the wrist
 * and the knuckle line, tilted toward the palm until no tip lies past it (the heel of the palm and the most curled
 * finger pads). Aligning that plane lays the hand down with its knuckles a little raised instead of driving curled
 * fingertips into the surface.
 */
export function palmNormal(side: 'l' | 'r', j: PalmJoints, tips: readonly Vec3[] = []): Vec3 | null {
  const along = unit(sub(j.middle, j.wrist));
  const across = unit(sub(j.index, j.pinky));
  if (!along || !across) return null;
  const n = unit(side === 'l' ? cross(along, across) : cross(across, along));
  if (!n) return null;
  // The metacarpal direction lies in the palm plane (the normal is perpendicular to it by construction).
  const a = along;
  let tilt = 0;
  for (const tip of tips) {
    const r = sub(tip, j.wrist);
    const depth = r[0] * n[0] + r[1] * n[1] + r[2] * n[2];
    const reach = r[0] * a[0] + r[1] * a[1] + r[2] * a[2];
    if (reach > 1e-6) tilt = Math.max(tilt, Math.atan2(depth, reach));
  }
  tilt = Math.min(tilt, MAX_TILT);
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  return unit([n[0] * c - a[0] * s, n[1] * c - a[1] * s, n[2] * c - a[2] * s]);
}

/** The resting plane tilts at most this far from the palm (rad): beyond it the fingers are clenched, not resting. */
const MAX_TILT = (40 * Math.PI) / 180;

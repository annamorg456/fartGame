// QR3 (SPEC §43.3): turning before walking. A transform-key segment that moves the character more than 30 cm in a
// direction more than 100° away from where it faces at the segment start (a path that starts behind it) gets a yaw
// override: the character turns toward the path over the 0.4–0.7 s before the move starts (while still standing),
// walks facing the path, and turns into the keyed facing over the last 0.4 s of the segment. Positions are not
// changed. Pure: a function of the keys and t (the scene evaluation and the foot plan use the same one).
import type { Keyframe, KeyTransform } from '../timeline/model.ts';

const MIN_DISTANCE = 0.3;
const MIN_ANGLE = 100;
const END_TURN = 0.4;

/** Degrees in (−180, 180]. */
export const wrapDeg = (d: number): number => {
  const w = ((((d + 180) % 360) + 360) % 360) - 180;
  return w === -180 ? 180 : w;
};

/** The heading (degrees, 0 = +Z, 90 = +X) of a key rotation (Euler XYZ degrees; a flipped (180, 180 − yaw, 180) reads right). */
export function yawOfRotation(deg: readonly number[]): number {
  const [x = 0, y = 0, z = 0] = deg;
  const flipped = Math.abs(Math.abs(x) - 180) < 1 && Math.abs(Math.abs(z) - 180) < 1;
  return wrapDeg(flipped ? 180 - y : y);
}

/** True for a rotation about the vertical only (plain or in the flipped (180, y, 180) form). */
export function isYawOnly(deg: readonly number[]): boolean {
  const [x = 0, , z = 0] = deg;
  const near = (v: number, to: number): boolean => Math.abs(Math.abs(v) - to) < 0.5;
  return (near(x, 0) && near(z, 0)) || (near(x, 180) && near(z, 180));
}

const headingOf = (dx: number, dz: number): number => (Math.atan2(dx, dz) * 180) / Math.PI;

/** How long the turn takes for a change of `angle` degrees. */
export const turnLength = (angle: number): number => Math.min(0.7, Math.max(0.4, 0.25 + (Math.abs(angle) / 180) * 0.45));

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

/**
 * The yaw override (degrees) at `t` given the keyed yaw there, or null when no turn applies. `keys` sorted by time.
 */
export function turnFirstYaw(keys: readonly Keyframe<KeyTransform>[] | undefined, t: number, keyedYaw: number): number | null {
  if (!keys || keys.length < 2) return null;
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    const dx = b.value.position[0] - a.value.position[0];
    const dz = b.value.position[2] - a.value.position[2];
    if (Math.hypot(dx, dz) < MIN_DISTANCE || b.t - a.t < 0.2) continue;
    const heading = headingOf(dx, dz);
    const facing = yawOfRotation(a.value.rotationDeg);
    const diff = wrapDeg(heading - facing);
    if (Math.abs(diff) <= MIN_ANGLE) continue;
    // The turn happens before the segment, inside the still time before it (from the previous key on).
    const prev = keys[i - 1];
    const still = prev ? Math.hypot(a.value.position[0] - prev.value.position[0], a.value.position[2] - prev.value.position[2]) < 0.05 : true;
    const room = still ? (prev ? a.t - prev.t : a.t) : 0;
    const full = turnLength(diff);
    const turnStart = a.t - Math.min(full, Math.max(0, room));
    if (t < turnStart || t > b.t) continue;
    // Toward the path from the turn start on (what does not fit before the move finishes in its first steps), then
    // into the keyed facing over the end of the segment.
    const progress = smooth((t - turnStart) / full);
    const endLen = Math.min(END_TURN, (b.t - a.t) / 2);
    const path = t <= a.t ? heading : wrapDeg(heading + wrapDeg(keyedYaw - heading) * smooth((t - (b.t - endLen)) / endLen));
    return wrapDeg(keyedYaw + wrapDeg(path - keyedYaw) * progress);
  }
  return null;
}

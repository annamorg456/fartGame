// Ground fit (SPEC §43.2, QR2): a foot follows what is under it (the floor, a rug, the mattress, a step, another
// character's back). The viewport casts straight down under the heel and the ball (viewport/feet/groundRays.ts);
// this turns the two hits into the ankle's lift, the foot's pitch along the slope (heel → ball) and its roll across
// it (the surface normal), limited so a foot never folds onto a wall or a step edge. Surfaces far above or below the
// foot's base (a couch seat beside the character, a drop) are not stood on. Pure.

/** A downward hit: height and the surface normal in the foot's frame (left, up, forward). */
export interface GroundHit {
  y: number;
  normal: readonly [number, number, number];
}

export interface FootGround {
  /** Metres the ankle moves up (negative: down) from where the clip has it. */
  lift: number;
  /** Radians about the foot's left axis (+ = toes up). */
  pitch: number;
  /** Radians about the foot's forward axis (+ = the left edge up). */
  roll: number;
}

export interface GroundOptions {
  /** The ground the clip assumes under the foot (the root's height). */
  base: number;
  /** Ankle-to-ball length (m). */
  footLength: number;
  /** Surfaces higher than base + maxRise or lower than base − maxDrop are ignored (m). */
  maxRise: number;
  maxDrop: number;
  /** Tilt limit (radians). */
  maxTilt: number;
}

export const NO_GROUND: FootGround = { lift: 0, pitch: 0, roll: 0 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A hit that counts as ground for this foot (within the rise and drop limits), else null. */
export function usable(hit: GroundHit | null, o: GroundOptions): GroundHit | null {
  if (!hit || !Number.isFinite(hit.y)) return null;
  if (hit.y > o.base + o.maxRise || hit.y < o.base - o.maxDrop) return null;
  return hit.normal[1] > 0.3 ? hit : null;
}

/** Lift, pitch and roll of a foot from the heel and ball hits. */
export function footGround(heelHit: GroundHit | null, ballHit: GroundHit | null, o: GroundOptions): FootGround {
  const heel = usable(heelHit, o);
  const ball = usable(ballHit, o);
  if (!heel && !ball) return NO_GROUND;
  const hy = heel?.y ?? ball!.y;
  const by = ball?.y ?? heel!.y;
  const pitch = clamp(Math.atan2(by - hy, Math.max(o.footLength, 1e-3)), -o.maxTilt, o.maxTilt);
  // The ankle rides the heel; a ball higher than the pitch limit allows lifts the whole foot instead.
  const lift = Math.max(hy, by - Math.sin(o.maxTilt) * o.footLength) - o.base;
  const n = [(heel?.normal[0] ?? 0) + (ball?.normal[0] ?? 0), (heel?.normal[1] ?? 0) + (ball?.normal[1] ?? 0)];
  const roll = clamp(Math.atan2(-(n[0] ?? 0), Math.max(1e-3, n[1] ?? 1)), -o.maxTilt, o.maxTilt);
  return { lift, pitch, roll };
}

/** Default limits for a body of `scale` (1 = 1.7 m): steps up to 22 cm, drops to 12 cm, tilts to 25°. */
export function groundOptions(base: number, footLength: number, scale: number): GroundOptions {
  return { base, footLength, maxRise: 0.22 * scale, maxDrop: 0.12 * scale, maxTilt: (25 * Math.PI) / 180 };
}

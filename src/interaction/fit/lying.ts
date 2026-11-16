// Lying fit (SPEC §43.1, QR1): the body length against the surface length. Distances are along the body axis from
// the pelvis (toward the head positive). The body slides so the shoulders stay on the surface; the head rests on the
// armrest or pillow at its end (the neck bends toward it, no clipping) or tucks when a wall is there; when the legs
// are longer than the room left, the feet hang over a low armrest or the edge, or the knees bend. Follow-up #44: the
// head rises only by how far its support stands above it, the slide is bounded, and an end measured right at the body
// with nothing rising there is a failed measurement (no surface under the rays), not a wall. Pure.
import type { LyingSupport } from './support.ts';

export interface LyingBody {
  /** Head top along the axis from the pelvis (m, positive). */
  crown: number;
  /** Shoulders (top of the chest) along the axis (m, positive). */
  shoulder: number;
  /** Heels along the axis toward the feet (m, positive). */
  heel: number;
  thigh: number;
  shin: number;
  /** Body scale (standing height / 1.7). */
  scale: number;
  /** How far the head's lowest point already is above the surface (m); absent = resting on it. */
  headClear?: number | undefined;
}

export type HeadRest = 'free' | 'support' | 'tuck';
export type LyingLegs = 'free' | 'bend' | 'over';

export interface LyingFit {
  /** Slide of the whole body along the axis (m; positive = toward the head end). */
  shift: number;
  head: HeadRest;
  /** How far the head rises onto its support (m along up; negative = tucked toward the chest). */
  headLift: number;
  legs: LyingLegs;
  /** Ankle target for bend / over: along the axis from the (shifted) pelvis (negative = toward the feet) and its height
   * above the surface. */
  ankle: { along: number; up: number } | null;
}

/** Armrests and pillows up to this high hold the head or the calves (× scale); higher is a wall. */
export const MAX_REST = 0.38;
/** Shoulders keep this much surface beyond them (m × scale). */
export const SHOULDER_MARGIN = 0.04;
/** The head may reach this far over its support (m × scale). */
export const HEAD_OVER = 0.16;
/** Follow-up #44: the body slides at most this far along itself (m × scale). */
export const MAX_SHIFT = 0.25;
/** An end closer than this with nothing rising there is a failed measurement, not the surface's end (m × scale). */
export const MIN_ROOM = 0.1;

/** The lying fit for a body on a measured surface. */
export function lyingFit(body: LyingBody, support: LyingSupport): LyingFit {
  const s = body.scale;
  const open = (end: LyingSupport['head']): number => (end.rise === null && end.room < MIN_ROOM * s ? Infinity : end.room);
  const headRoom = open(support.head);
  const feetRoom = open(support.feet);
  const headRise = support.head.rise;
  const feetRise = support.feet.rise;
  /** The lift that puts the head on a support `rise` high (only what it stands above the head now). */
  const liftOnto = (rise: number): number => Math.min(rise, Math.max(0, rise - (body.headClear ?? 0)));
  const headSupport = headRise !== null && headRise <= MAX_REST * s;
  const feetLowRest = feetRise === null || feetRise <= MAX_REST * s;

  // 1. Slide: shoulders within the surface; without a head support, the crown too.
  let shift = 0;
  const shoulderLimit = headRoom - SHOULDER_MARGIN * s - body.shoulder;
  const crownLimit = headRoom - body.crown;
  const maxShift = headSupport ? shoulderLimit : Math.min(shoulderLimit, crownLimit);
  if (maxShift < 0) shift = maxShift;
  // The feet end pushes toward the head when there is room (never past the head end's limit).
  const heelOver = body.heel - shift - feetRoom;
  if (heelOver > 0 && !feetLowRest && maxShift > shift) shift = Math.min(maxShift, shift + heelOver);
  shift = Math.max(-MAX_SHIFT * s, Math.min(MAX_SHIFT * s, shift));

  // 2. Head.
  let head: HeadRest = 'free';
  let headLift = 0;
  const crownOver = body.crown + shift - headRoom;
  if (crownOver > 0) {
    if (headSupport && headRise !== null) {
      head = 'support';
      headLift = liftOnto(headRise);
    } else {
      head = 'tuck';
      headLift = -Math.min(0.12 * s, crownOver);
    }
  } else if (headRise !== null && headSupport && crownOver > -0.12 * s) {
    // A pillow right at the head: rest on it.
    head = 'support';
    headLift = liftOnto(headRise) * Math.max(0, 1 + crownOver / (0.12 * s));
  }

  // 3. Legs.
  let legs: LyingLegs = 'free';
  let ankle: LyingFit['ankle'] = null;
  const over = body.heel - shift - feetRoom;
  if (over > 0.01 * s) {
    if (feetLowRest) {
      // Calves over the armrest (or the edge), feet hanging past it.
      legs = 'over';
      const rise = feetRise ?? 0;
      ankle = { along: -(feetRoom + Math.min(over, 0.18 * s) + 0.04 * s), up: rise + 0.05 * s };
    } else {
      legs = 'bend';
      ankle = { along: -(feetRoom - 0.05 * s), up: 0.07 * s };
    }
  }
  return { shift, head, headLift, legs, ankle };
}

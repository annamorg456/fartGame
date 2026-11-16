// Foot contact windows (SPEC §43.2, QR2): the manifest's per-clip planted intervals (seconds; a loop's last interval
// may run past the clip length and wrap: asset-pipeline/node/footContacts.ts and ANQ2's captures) read at a clip time.
// A foot carries weight inside an interval; the lock weight ramps over LOCK_RAMP_S at the window's ends so a foot
// never pops between locked and free. Clips without contacts plant both feet all the time (still poses). Pure.

export type Interval = readonly [number, number];
export interface ClipContacts {
  l: readonly Interval[];
  r: readonly Interval[];
}
export type FootSide = 'l' | 'r';
export const FEET: readonly FootSide[] = ['l', 'r'];

/** The lock weight ramps in and out over this long at a contact window's ends (seconds of clip time). */
export const LOCK_RAMP_S = 0.06;

export interface StanceSample {
  planted: boolean;
  /** Clip seconds since the window began (0 when free). */
  since: number;
  /** Clip seconds until the window ends (0 when free; Infinity for a foot planted for good). */
  left: number;
  /** 0–1: the lock weight (ramped at the window ends). */
  weight: number;
}

const FREE: StanceSample = { planted: false, since: 0, left: 0, weight: 0 };

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

/**
 * The stance of one foot at clip time `c` of a clip `duration` long. Loops wrap (an interval past the end covers the
 * start of the next cycle); a one-shot clamps. A window covering the whole loop is planted for good (no ramps).
 */
export function stanceAt(intervals: readonly Interval[] | undefined, c: number, duration: number, loop: boolean): StanceSample {
  if (!intervals) return { planted: true, since: c, left: Infinity, weight: 1 };
  const d = Math.max(duration, 1e-3);
  const t = loop ? ((c % d) + d) % d : Math.min(Math.max(c, 0), d);
  for (const [a, b] of intervals) {
    if (b - a >= d - 1e-3 && loop) return { planted: true, since: t - a, left: Infinity, weight: 1 };
    // Shifts that can bring t into [a, b] (loops: the interval may also be read one cycle earlier).
    for (const shift of loop ? [0, d] : [0]) {
      const x = t + shift;
      if (x < a - 1e-6 || x > b + 1e-6) continue;
      const since = x - a;
      const left = b - x;
      const startsAtClip = !loop && a <= 1e-6;
      const endsAtClip = !loop && b >= d - 1e-6;
      const rampIn = startsAtClip ? 1 : smooth(since / LOCK_RAMP_S);
      const rampOut = endsAtClip ? 1 : smooth(left / LOCK_RAMP_S);
      return { planted: true, since, left: endsAtClip ? Infinity : left, weight: Math.min(rampIn, rampOut) };
    }
  }
  return FREE;
}

/** Both feet at clip time `c`. */
export function feetAt(contacts: ClipContacts | undefined, c: number, duration: number, loop: boolean): Record<FootSide, StanceSample> {
  return { l: stanceAt(contacts?.l, c, duration, loop), r: stanceAt(contacts?.r, c, duration, loop) };
}

/**
 * Clip times where both feet are planted (double support), as window midpoints: walks start and stop there (the cycle
 * phase of a speed-matched walk begins on one, walk.ts). Empty when the feet never share the floor.
 */
export function doubleSupport(contacts: ClipContacts | undefined, duration: number, loop: boolean, step = 1 / 60): number[] {
  if (!contacts) return [0];
  const out: number[] = [];
  let start = -1;
  const n = Math.max(1, Math.round(duration / step));
  for (let i = 0; i <= n; i++) {
    const c = (i / n) * duration;
    const both = i < n && stanceAt(contacts.l, c, duration, loop).planted && stanceAt(contacts.r, c, duration, loop).planted;
    if (both && start < 0) start = c;
    if (!both && start >= 0) {
      out.push((start + c - step) / 2);
      start = -1;
    }
  }
  return out;
}

/** True when the clip lifts a foot at some point (it has a gap in either foot's contacts). */
export function liftsFeet(contacts: ClipContacts | undefined, duration: number): boolean {
  if (!contacts) return false;
  const covers = (list: readonly Interval[]): boolean => list.some(([a, b]) => b - a >= duration - 1e-3);
  return !covers(contacts.l) || !covers(contacts.r);
}

// QR4 (SPEC §43.4): state-dependent blinks, a pure function of (seed, scene time, state at time). Time is cut into
// 0.5 s slots; each slot holds at most one candidate blink at a seeded moment, which happens with probability
// rate × slot (the rate read at the candidate's time) unless an earlier candidate is closer than the refractory gap.
// Rate: about 17 a minute at rest, more while talking or nervous, fewer while staring. Some blinks are half blinks;
// tired or relieved characters blink slowly. Pure.
import { hash3 } from './noise.ts';

export const BLINK_SLOT_S = 0.5;
/** No two blink candidates closer than this (seconds). */
export const BLINK_REFRACTORY_S = 0.9;
export const REST_BLINK_RATE = 0.28;

export interface BlinkState {
  /** Talking (0–1). */
  talking: number;
  /** Nervous or embarrassed (0–1). */
  nervous: number;
  /** Staring at a look target (0–1). */
  staring: number;
  /** Tired (0–1): slower blinks. */
  tired: number;
  /** Relieved (0–1, shortly after a reaction): slow blinks. */
  relieved: number;
}

export const CALM_BLINKS: BlinkState = { talking: 0, nervous: 0, staring: 0, tired: 0, relieved: 0 };

/** Blinks per second in a state. */
export function blinkRate(s: BlinkState): number {
  const c = (v: number): number => Math.min(1, Math.max(0, v));
  return REST_BLINK_RATE * (1 + 0.6 * c(s.talking)) * (1 + 0.9 * c(s.nervous)) * (1 - 0.55 * c(s.staring)) * (1 - 0.15 * c(s.tired));
}

export interface BlinkEvent {
  start: number;
  /** Peak closure (1, or about 0.55 for a half blink). */
  peak: number;
  close: number;
  hold: number;
  open: number;
}

const NORMAL = { close: 0.04, hold: 0.02, open: 0.06 };
const SLOW = { close: 0.1, hold: 0.06, open: 0.16 };

function candidate(seed: number, k: number): number {
  return (k + hash3(seed, 100, k)) * BLINK_SLOT_S;
}

function occurs(seed: number, k: number, stateAt: (t: number) => BlinkState): boolean {
  const at = candidate(seed, k);
  return hash3(seed, 101, k) < blinkRate(stateAt(at)) * BLINK_SLOT_S;
}

/** The blink of slot k, or null. */
export function blinkEvent(seed: number, k: number, stateAt: (t: number) => BlinkState): BlinkEvent | null {
  if (!occurs(seed, k, stateAt)) return null;
  const start = candidate(seed, k);
  for (const j of [k - 1, k - 2]) {
    if (start - candidate(seed, j) < BLINK_REFRACTORY_S && occurs(seed, j, stateAt)) return null;
  }
  const s = stateAt(start);
  const h = hash3(seed, 102, k);
  const slow = Math.max(s.tired, s.relieved);
  if (slow > 0 && h > 1 - 0.6 * slow) return { start, peak: 1, ...SLOW };
  if (h < 0.12 + 0.1 * Math.min(1, s.nervous)) return { start, peak: 0.5 + 0.1 * hash3(seed, 103, k), close: 0.035, hold: 0.015, open: 0.05 };
  return { start, peak: 1, ...NORMAL };
}

/** Closure of one blink at t (0 open … peak). */
export function blinkCurve(e: BlinkEvent, t: number): number {
  const dt = t - e.start;
  if (dt <= 0) return 0;
  if (dt < e.close) return e.peak * (dt / e.close);
  if (dt < e.close + e.hold) return e.peak;
  const u = (dt - e.close - e.hold) / e.open;
  if (u >= 1) return 0;
  return e.peak * (1 - u * u * (3 - 2 * u));
}

/** Eyelid closure at t (0 open, 1 closed). */
export function lifeBlinkAt(seed: number, t: number, stateAt: (t: number) => BlinkState): number {
  const k = Math.floor(t / BLINK_SLOT_S);
  let out = 0;
  for (const j of [k - 1, k]) {
    const e = blinkEvent(seed, j, stateAt);
    if (e) out = Math.max(out, blinkCurve(e, t));
  }
  return out;
}

/** Blink starts in [from, to) (tests, QA). */
export function blinkStarts(seed: number, from: number, to: number, stateAt: (t: number) => BlinkState): BlinkEvent[] {
  const out: BlinkEvent[] = [];
  for (let k = Math.floor(from / BLINK_SLOT_S); k * BLINK_SLOT_S < to; k++) {
    const e = blinkEvent(seed, k, stateAt);
    if (e && e.start >= from && e.start < to) out.push(e);
  }
  return out;
}

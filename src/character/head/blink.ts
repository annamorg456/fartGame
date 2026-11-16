// Idle blinks (SPEC §31.4): always on, seeded intervals of 2–6 s, 120 ms each. Stateless: the eyelid closure is a
// pure function of (seed, t), so scrubbing and offline rendering give the same blinks as live playback.
//
// Time is cut into 4 s windows; window w holds one blink starting at 4w + 1 + 2·h(seed, w) with h ∈ [0, 1), so two
// consecutive blinks are always 2–6 s apart.

export const BLINK_WINDOW_S = 4;
export const BLINK_DURATION_S = 0.12;
const CLOSE_S = 0.04;
const HOLD_S = 0.02;

/** Deterministic hash of (seed, window) to [0, 1). */
export function blinkHash(seed: number, window: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(window | 0, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/** Start time (seconds) of the blink in window `w`. */
export function blinkStart(seed: number, window: number): number {
  return window * BLINK_WINDOW_S + 1 + 2 * blinkHash(seed, window);
}

/** Eyelid closure at time t: 0 open, 1 closed (fast close, short hold, slower open). */
export function blinkAt(seed: number, t: number): number {
  const window = Math.floor(t / BLINK_WINDOW_S);
  const dt = t - blinkStart(seed, window);
  if (dt < 0 || dt >= BLINK_DURATION_S) return 0;
  if (dt < CLOSE_S) return dt / CLOSE_S;
  if (dt < CLOSE_S + HOLD_S) return 1;
  const open = (dt - CLOSE_S - HOLD_S) / (BLINK_DURATION_S - CLOSE_S - HOLD_S);
  return 1 - open * open * (3 - 2 * open);
}

/** Stable numeric seed from an entity id. */
export function seedFromId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Hands grab the cloth (SPEC §44.2, BLQ2). Bed actions and blanket clips carry grab windows per hand (clip seconds,
// grabWindows.ts); custom animation keys "Grab blanket" per hand. The recorder turns them into a per-frame weight per
// hand (inputs.ts `grabs`); during a window the cloth particles nearest to the hand when it closes follow the hand as
// soft pins (bunched into the fist), so the hands move the blanket instead of keyed shapes. The grab state (which
// particles, their offsets) lives in the bake and goes into its checkpoints. Pure and deterministic.

/** A grab window in clip seconds: the hand closes over [from, from + ramp], holds, and opens over [to − ramp, to]. */
export interface GrabWindow {
  hand: 'l' | 'r';
  from: number;
  to: number;
}

/** Ramp (s) at both ends of a window and around a keyed grab change. */
export const GRAB_RAMP = 0.12;
/** Reach (m) from the hand center within which particles can be taken, and how many at most. */
export const GRAB_RADIUS = 0.17;
export const GRAB_MAX = 12;
/** Offsets shrink to this share: the taken cloth bunches into the fist. */
export const GRAB_GATHER = 0.35;
/** Pin weight of a full grab (stronger than the keyed pins: the hand wins). */
export const GRAB_STRENGTH = 3;
/** Inputs per hand: x, y, z (bed space), weight 0–1. */
export const HAND_FLOATS = 4;

const smooth = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** Weight 0–1 of one window at clip time t (ramped in and out). */
export function windowGrab(w: Pick<GrabWindow, 'from' | 'to'>, t: number, ramp = GRAB_RAMP): number {
  if (!(w.to > w.from) || t <= w.from || t >= w.to) return 0;
  const r = Math.min(ramp, (w.to - w.from) / 2);
  return Math.min(smooth((t - w.from) / r), smooth((w.to - t) / r));
}

/** Weight of a hand at clip time t over a list of windows (the strongest). */
export function handGrab(windows: readonly GrabWindow[], hand: 'l' | 'r', t: number): number {
  let best = 0;
  for (const w of windows) if (w.hand === hand) best = Math.max(best, windowGrab(w, t));
  return best;
}

/** Windows of a left-side clip for the mirrored right-side clip (hands swap). */
export const mirrorWindows = (windows: readonly GrabWindow[]): GrabWindow[] =>
  windows.map((w) => ({ ...w, hand: w.hand === 'l' ? 'r' : 'l' }));

/**
 * A step-keyed 0/1 value (the "Grab blanket" keys) ramped over GRAB_RAMP after each change: `keys` sorted by t with
 * values 0 or 1, `base` the value before the first key.
 */
export function steppedGrab(keys: readonly { t: number; value: number }[], base: number, t: number, ramp = GRAB_RAMP): number {
  let prev = base > 0.5 ? 1 : 0;
  let value = prev;
  let since = -Infinity;
  for (const k of keys) {
    if (k.t > t) break;
    const v = k.value > 0.5 ? 1 : 0;
    if (v !== value) {
      prev = value;
      value = v;
      since = k.t;
    }
  }
  const u = smooth((t - since) / ramp);
  return prev + (value - prev) * u;
}

/** One hand's grab: the taken particles and their offsets from the hand. */
interface HandState {
  count: number;
  idx: Int32Array;
  off: Float64Array;
  /** Falloff per taken particle (1 at the hand, less at the reach). */
  fall: Float64Array;
}

/** State floats per hand in a checkpoint: count, then GRAB_MAX × (index, offset x, y, z, falloff). */
export const HAND_STATE_FLOATS = 1 + GRAB_MAX * 5;

export class ClothGrabs {
  private readonly hands: HandState[];

  constructor(readonly handCount: number) {
    this.hands = Array.from({ length: handCount }, () => ({
      count: 0, idx: new Int32Array(GRAB_MAX), off: new Float64Array(GRAB_MAX * 3), fall: new Float64Array(GRAB_MAX),
    }));
  }

  /** Number of hands holding cloth now. */
  get holding(): number {
    return this.hands.reduce((n, h) => n + (h.count > 0 ? 1 : 0), 0);
  }

  /** Particles held by hand h (tests). */
  held(h: number): number[] {
    const s = this.hands[h]!;
    return Array.from(s.idx.subarray(0, s.count));
  }

  /**
   * Updates the grabs for a frame and writes their pins. `hands0` / `hands1` are HAND_FLOATS per hand at the frame's
   * start and end; `x` the cloth positions (3 per particle); pins take the stronger weight (pinWeight) with targets
   * moving with the hand. `skip(p)` excludes particles (none by default). Returns the largest grab weight this frame.
   */
  update(x: ArrayLike<number>, n: number, hands0: ArrayLike<number>, hands1: ArrayLike<number>,
    pinWeight: Float64Array, pinFrom: Float64Array, pinTo: Float64Array): number {
    let most = 0;
    for (let h = 0; h < this.handCount; h++) {
      const o = h * HAND_FLOATS;
      const w = hands1[o + 3]!;
      const s = this.hands[h]!;
      if (!(w > 0)) {
        s.count = 0;
        continue;
      }
      // A hand that appears this frame starts at its end pose; it takes the cloth where it is at the frame's start.
      const a = hands0[o + 3]! > 0 ? hands0 : hands1;
      if (s.count === 0) this.take(s, x, n, a[o]!, a[o + 1]!, a[o + 2]!);
      if (s.count === 0) continue;
      most = Math.max(most, w);
      for (let k = 0; k < s.count; k++) {
        const p = s.idx[k]!;
        const weight = GRAB_STRENGTH * w * s.fall[k]!;
        if (weight <= pinWeight[p]!) continue;
        pinWeight[p] = weight;
        for (let e = 0; e < 3; e++) {
          pinFrom[p * 3 + e] = a[o + e]! + s.off[k * 3 + e]!;
          pinTo[p * 3 + e] = hands1[o + e]! + s.off[k * 3 + e]!;
        }
      }
    }
    return most;
  }

  /** Takes the particles nearest to the hand at (hx, hy, hz) within the reach. */
  private take(s: HandState, x: ArrayLike<number>, n: number, hx: number, hy: number, hz: number): void {
    const r2 = GRAB_RADIUS * GRAB_RADIUS;
    const found: Array<[number, number]> = [];
    for (let p = 0; p < n; p++) {
      const dx = x[p * 3]! - hx;
      const dy = x[p * 3 + 1]! - hy;
      const dz = x[p * 3 + 2]! - hz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2) found.push([d2, p]);
    }
    found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    s.count = Math.min(GRAB_MAX, found.length);
    for (let k = 0; k < s.count; k++) {
      const [d2, p] = found[k]!;
      s.idx[k] = p;
      s.off[k * 3] = (x[p * 3]! - hx) * GRAB_GATHER;
      s.off[k * 3 + 1] = (x[p * 3 + 1]! - hy) * GRAB_GATHER;
      s.off[k * 3 + 2] = (x[p * 3 + 2]! - hz) * GRAB_GATHER;
      s.fall[k] = 1 - 0.6 * (Math.sqrt(d2) / GRAB_RADIUS);
    }
  }

  /** Serializes the state (HAND_STATE_FLOATS per hand). */
  save(out: Float64Array, o: number): void {
    for (const s of this.hands) {
      out[o] = s.count;
      for (let k = 0; k < GRAB_MAX; k++) {
        const b = o + 1 + k * 5;
        out[b] = s.idx[k]!;
        out[b + 1] = s.off[k * 3]!;
        out[b + 2] = s.off[k * 3 + 1]!;
        out[b + 3] = s.off[k * 3 + 2]!;
        out[b + 4] = s.fall[k]!;
      }
      o += HAND_STATE_FLOATS;
    }
  }

  load(src: Float64Array, o: number): void {
    for (const s of this.hands) {
      s.count = Math.min(GRAB_MAX, Math.max(0, Math.round(src[o] ?? 0)));
      for (let k = 0; k < GRAB_MAX; k++) {
        const b = o + 1 + k * 5;
        s.idx[k] = Math.round(src[b] ?? 0);
        s.off[k * 3] = src[b + 1] ?? 0;
        s.off[k * 3 + 1] = src[b + 2] ?? 0;
        s.off[k * 3 + 2] = src[b + 3] ?? 0;
        s.fall[k] = src[b + 4] ?? 0;
      }
      o += HAND_STATE_FLOATS;
    }
  }

  get stateSize(): number {
    return this.handCount * HAND_STATE_FLOATS;
  }
}

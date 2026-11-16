// QR5 (SPEC §43.5): lip sync v2. Four mouth shapes per 10 ms frame from a voice line's band energies (audio/bands.ts)
// and its V1 mouth curve (the gated, normalised openness):
//   open    the jaw: the openness, more when the first formant is high (mid band over low: "a" opens, "ee"/"oo" less)
//   wide    spread lips: the second formant high (high-mid over mid: "ee", "i") and sibilants ("s", "sh")
//   round   rounded lips: the second formant low (little high-mid: "o", "u", "w")
//   closed  lips together: the nasal hum ("m": almost only the low band) and plosive closures ("b", "p"): a short
//           near-silence right before a sharp onset closes the lips for its last 80 ms
// Each shape is smoothed (fast attack, short release) and a closure overrides the others. `visemeUnits` turns a frame
// into facial units. Pure.
import { BAND_COUNT } from '../../audio/bands.ts';
import { pair, type UnitWeights } from './units.ts';

export interface VisemeFrame {
  open: number;
  wide: number;
  round: number;
  closed: number;
}

export const VISEME_CHANNELS = 4;
export const NO_VISEME: Readonly<VisemeFrame> = { open: 0, wide: 0, round: 0, closed: 0 };

const ramp = (a: number, b: number, x: number): number => {
  const c = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return c * c * (3 - 2 * c);
};

/** Frames (10 ms) of closure before a plosive onset, and the quiet run lengths that count as a stop gap. */
const CLOSE_FRAMES = 8;
const GAP_MIN = 2;
const GAP_MAX = 30;

/** The speaking level: the 90th percentile of the frame powers above a −70 dB floor (0 when silent). */
export function speakingPower(power: Float32Array): number {
  const loud = [...power].filter((e) => e > 1e-7).sort((a, b) => a - b);
  return loud.length ? loud[Math.min(loud.length - 1, Math.floor(loud.length * 0.9))]! : 0;
}

/**
 * The viseme track of a line (frames × 4: open, wide, round, closed). `bands`: frames × 4 band amplitudes; `curve`:
 * the V1 mouth curve (same frame rate). `rate`: frames per second.
 */
export function visemeTrack(bands: Float32Array, curve: Float32Array, rate = 100): Float32Array {
  const count = Math.floor(bands.length / BAND_COUNT);
  const out = new Float32Array(count * VISEME_CHANNELS);
  if (!count) return out;
  const power = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let e = 0;
    for (let b = 0; b < BAND_COUNT; b++) e += bands[i * BAND_COUNT + b]! ** 2;
    power[i] = e;
  }
  const level = speakingPower(power);
  if (level <= 0) return out;
  const quiet = (i: number): boolean => power[i]! < 0.06 * level;
  const loud = (i: number): boolean => power[i]! > 0.3 * level;
  // Plosive closures: quiet runs of 20–300 ms followed within 20 ms by a loud onset.
  const plosive = new Float32Array(count);
  let run = 0;
  for (let i = 0; i < count; i++) {
    if (quiet(i)) {
      run++;
      continue;
    }
    if (run >= GAP_MIN && run <= GAP_MAX) {
      const onset = loud(i) || (i + 1 < count && loud(i + 1)) || (i + 2 < count && loud(i + 2));
      if (onset) for (let j = Math.max(0, i - Math.min(run, CLOSE_FRAMES)); j < i; j++) plosive[j] = 1;
    }
    run = 0;
  }
  const raw = new Float32Array(count * VISEME_CHANNELS);
  for (let i = 0; i < count; i++) {
    const e = (b: number): number => bands[i * BAND_COUNT + b]! ** 2;
    const [e0, e1, e2, e3] = [e(0), e(1), e(2), e(3)];
    const total = e0 + e1 + e2 + e3 + 1e-12;
    const voiced = Math.min(1, Math.max(0, curve[i] ?? 0));
    const presence = ramp(0.02, 0.2, power[i]! / level);
    const f1 = e1 / (e0 + e1 + 1e-12);
    const f2 = e2 / (e1 + e2 + 1e-12);
    const low = e0 / total;
    const fric = ramp(0.35, 0.6, e3 / total) * presence;
    const nasal = ramp(0.88, 0.96, low) * presence;
    const open = voiced * (0.35 + 0.65 * ramp(0.3, 0.65, f1)) * (1 - nasal) * (1 - 0.6 * fric);
    const wide = Math.max(voiced * ramp(0.55, 0.78, f2), 0.6 * fric) * (1 - nasal);
    const round = voiced * (1 - ramp(0.2, 0.42, f2)) * (1 - nasal) * (1 - fric);
    const closed = Math.max(plosive[i]!, nasal);
    raw.set([open, wide, round, closed], i * VISEME_CHANNELS);
  }
  // One-pole smoothing per shape (attack, release in seconds).
  const times: ReadonlyArray<readonly [number, number]> = [[0.025, 0.05], [0.03, 0.06], [0.03, 0.07], [0.012, 0.04]];
  const dt = 1 / rate;
  for (let c = 0; c < VISEME_CHANNELS; c++) {
    const [attack, release] = times[c]!;
    const up = 1 - Math.exp(-dt / attack);
    const down = 1 - Math.exp(-dt / release);
    let y = 0;
    for (let i = 0; i < count; i++) {
      const x = raw[i * VISEME_CHANNELS + c]!;
      y += (x - y) * (x > y ? up : down);
      out[i * VISEME_CHANNELS + c] = y < 1e-4 ? 0 : y;
    }
  }
  for (let i = 0; i < count; i++) {
    const o = i * VISEME_CHANNELS;
    const closed = out[o + 3]!;
    out[o] = out[o]! * (1 - closed);
    out[o + 1] = out[o + 1]! * (1 - 0.8 * closed);
    out[o + 2] = out[o + 2]! * (1 - 0.6 * closed);
  }
  return out;
}

/** The track at `t` seconds into the source (linear between frames; zero outside). */
export function visemeAt(track: Float32Array, t: number, rate = 100): VisemeFrame {
  const count = track.length / VISEME_CHANNELS;
  const x = t * rate;
  if (!(x >= 0) || x > count - 1) return NO_VISEME;
  const i = Math.floor(x);
  const f = x - i;
  const j = Math.min(count - 1, i + 1);
  const at = (c: number): number => track[i * VISEME_CHANNELS + c]! * (1 - f) + track[j * VISEME_CHANNELS + c]! * f;
  return { open: at(0), wide: at(1), round: at(2), closed: at(3) };
}

/** Facial units of a mouth shape (`gain` scales it: line fades, the per-character intensity). */
export function visemeUnits(v: VisemeFrame, gain = 1): UnitWeights {
  const g = Math.max(0, gain);
  const { open, wide, round, closed } = { open: v.open * g, wide: v.wide * g, round: v.round * g, closed: v.closed * g };
  const jaw = 0.7 * open + 0.12 * round;
  const units: UnitWeights = {
    jawOpen: jaw,
    ...pair('mouthLowerDown', 0.3 * open + 0.15 * wide),
    ...pair('mouthUpperUp', 0.08 * open + 0.2 * wide),
    ...pair('mouthStretch', 0.45 * wide),
    ...pair('mouthSmile', 0.1 * wide),
    ...pair('mouthPress', 0.35 * closed),
    mouthPucker: 0.65 * round,
    mouthFunnel: 0.5 * round * (0.3 + 0.7 * Math.min(1, open * 2)),
    mouthRollLower: 0.12 * closed,
    // Lips together over whatever jaw opening the rest of the face keeps (clampUnits caps it at the jaw).
    mouthClose: 0.6 * closed,
  };
  return units;
}

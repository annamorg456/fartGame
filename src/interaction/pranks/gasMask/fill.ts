// Gas through the hose and inside the mask (SPEC §23.8, P7): a captured fart is drawn into the free end, a few puffs
// travel along the hose (transit = length ÷ speed) and the gas then fills both eye windows. The fill level adds up over
// several farts and decays (Σ size · e^(−Δt / 15 s)); taking the mask off lets out what is left as a burst at the face.
// Pure functions of scene time, so scrubbing and rendering agree.
import type { EventPalette } from '../../../animation/timeline/model.ts';

type Id = string;

/** Seconds the cloud takes to be drawn into the opening. */
export const DRAW_IN = 0.35;
/** Seconds the windows take to fill once the gas arrives. */
export const FILL_TIME = 3;
/** Decay time constant of the gas in the mask (s). */
export const DECAY = 15;
/** Puffs that travel along the hose per captured fart, and the head start of each (s). */
export const PUFFS = 3;
/** Raw fill below which the mask counts as clear. */
export const CLEAR = 0.03;
/** Fill (raw) that saturates the windows: level = 1 − e^(−raw · SATURATE). */
export const SATURATE = 0.9;

/** One captured fart. */
export interface Capture {
  eventId: Id;
  /** The farting character. */
  characterId: Id;
  /** The fart's time. */
  t: number;
  /** When the cloud is in the hose (the puffs start). */
  drawnAt: number;
  /** When the gas reaches the mask. */
  arrive: number;
  /** Amount of gas (P6 `eventAmount`: 1 = a neutral fart). */
  amount: number;
  palette: EventPalette;
  /** P6 custom colors of the fart (absent = the palette's). */
  colors?: readonly [string, string];
  seed: number;
}

/** When a fart at `t` is in the hose and when it arrives in the mask. */
export function captureTimes(t: number, transit: number): { drawnAt: number; arrive: number } {
  const drawnAt = t + DRAW_IN;
  return { drawnAt, arrive: drawnAt + Math.max(0, transit) };
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** The share of one capture still in the mask at t (filling in over FILL_TIME, decaying with DECAY). */
export function captureShare(c: Pick<Capture, 'arrive' | 'amount'>, t: number): number {
  if (t < c.arrive) return 0;
  const dt = t - c.arrive;
  return Math.max(0, c.amount) * smooth(dt / FILL_TIME) * Math.exp(-dt / DECAY);
}

/** True while the mask is on (worn the whole time when `offAt` is null). */
export const wornAt = (offAt: number | null, t: number): boolean => offAt === null || t < offAt;

/**
 * Follow-up #45 (SPEC §49.3): true while the mask is on the face: from `onAt` (absent or null = from the start) until
 * `offAt`. Every "is it worn" decision uses it (captures, the runtime, smell reactions, hidden glasses and clothespin).
 */
export const wornIn = (m: { onAt?: number | null; offAt: number | null }, t: number): boolean =>
  (m.onAt == null || t >= m.onAt) && wornAt(m.offAt, t);

export interface FillState {
  /** Σ shares (1 ≈ one neutral fart). */
  raw: number;
  /** 0–1 how full the windows look. */
  level: number;
  /** Each capture's weight in the color mix (sums to 1 when raw > 0). */
  weights: number[];
  /** 0–1 how much the gas swirls (fresh gas swirls more). */
  swirl: number;
}

/** The gas in the mask at t (empty once it is off: the gas came out at the face). */
export function fillAt(captures: readonly Capture[], t: number, offAt: number | null): FillState {
  const weights = captures.map(() => 0);
  if (!wornAt(offAt, t)) return { raw: 0, level: 0, weights, swirl: 0 };
  let raw = 0;
  let fresh = 0;
  captures.forEach((c, i) => {
    const s = captureShare(c, t);
    weights[i] = s;
    raw += s;
    if (s > 0) fresh += s * Math.exp(-(t - c.arrive) / 4);
  });
  if (raw > 0) for (let i = 0; i < weights.length; i++) weights[i] = (weights[i] ?? 0) / raw;
  return { raw, level: 1 - Math.exp(-raw * SATURATE), weights, swirl: raw > 0 ? Math.min(1, 0.35 + 0.65 * (fresh / raw)) : 0 };
}

/** The gas left in the mask just before it comes off (the release burst's size), or 0. */
export function releaseAmount(captures: readonly Capture[], offAt: number | null): number {
  if (offAt === null) return 0;
  const raw = captures.reduce((sum, c) => sum + captureShare(c, offAt - 1e-6), 0);
  return raw > CLEAR ? raw : 0;
}

export interface TransitPuff {
  /** Arc fraction along the hose: 0 = the free end, 1 = the mask's port. */
  u: number;
  /** 0–1 bulge strength. */
  strength: number;
  /** Index into the captures (for the color). */
  capture: number;
}

/** The puffs travelling along the hose at t (a bulge running through the tube). */
export function transitPuffs(captures: readonly Capture[], t: number): TransitPuff[] {
  const out: TransitPuff[] = [];
  captures.forEach((c, i) => {
    const transit = c.arrive - c.drawnAt;
    if (transit <= 0) return;
    const gap = Math.min(0.3, transit * 0.18);
    for (let k = 0; k < PUFFS; k++) {
      const start = c.drawnAt - 0.12 + k * gap;
      const u = (t - start) / transit;
      if (u < 0 || u > 1) continue;
      // Each bulge swells in at the opening and fades as it enters the mask.
      const edge = Math.min(1, u / 0.06, (1 - u) / 0.08);
      out.push({ u, strength: Math.min(1, Math.sqrt(Math.max(0, c.amount))) * (1 - 0.25 * k) * edge, capture: i });
    }
  });
  return out;
}

/** True while some gas of a capture is being drawn into the opening (the cloud there is pulled in and fades). */
export const drawingIn = (c: Pick<Capture, 't' | 'drawnAt'>, t: number): boolean => t >= c.t && t < c.drawnAt;

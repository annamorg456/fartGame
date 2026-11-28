// His meter (docs/GAME_PLAN.md §3, §7.1): tolerance levels, what each bar hit is worth, the positions' strength and
// build-up, the meter's rise, build-up and recovery, the faint. Starting values to tune in play. Pure.
import type { ToleranceId } from './types.ts';

export interface Tolerance {
  label: string;
  meter: number;
  feel: string;
}

export const TOLERANCES: Readonly<Record<ToleranceId, Tolerance>> = {
  glass: { label: 'Glass nose', meter: 60, feel: 'Faints fast. Short sessions, easy.' },
  light: { label: 'Light', meter: 80, feel: 'A little sensitive.' },
  average: { label: 'Average', meter: 100, feel: 'The default.' },
  tough: { label: 'Tough', meter: 130, feel: 'Takes a lot.' },
  iron: { label: 'Iron nose', meter: 170, feel: 'Long sessions. She will need a lot of food.' },
};
export const TOLERANCE_IDS = Object.keys(TOLERANCES) as ToleranceId[];

export type HitZone = 'dud' | 'weak' | 'normal' | 'strong' | 'deadly';
export const HIT_ZONES: readonly HitZone[] = ['dud', 'weak', 'normal', 'strong', 'deadly'];

/**
 * What a hit is worth before the multipliers, and the gas it uses. Balance (lane LC with lane LA's simulator,
 * core/sim/session.ts): the plan's gas costs × 0.32, so a fed girl (60–80 gas) carries a whole session of 15–20 farts.
 */
export const HITS: Readonly<Record<HitZone, { stink: number; gas: number; label: string }>> = {
  dud: { stink: 2, gas: 0.6, label: 'Dud' },
  weak: { stink: 5, gas: 1.3, label: 'Weak' },
  normal: { stink: 10, gas: 2.6, label: 'Normal' },
  strong: { stink: 16, gas: 3.8, label: 'STRONG' },
  deadly: { stink: 24, gas: 5.8, label: 'DEADLY' },
};

export type PositionId = 'faceSitReal' | 'faceSitSquat' | 'allFours' | 'chair' | 'hipSniff' | 'seatBox' | 'dutchOven' | 'fartBox' | 'gasMask' | 'passing';

/** Strength per fart and build-up (0 none; the share of each fart's stink kept as a concentration). */
export const POSITIONS: Readonly<Record<PositionId, { label: string; strength: number; buildUp: number }>> = {
  faceSitReal: { label: 'Face-sit (real sit)', strength: 1.7, buildUp: 0 },
  faceSitSquat: { label: 'Face-sit (squat)', strength: 1.5, buildUp: 0 },
  allFours: { label: 'On all fours', strength: 1.2, buildUp: 0 },
  chair: { label: 'Behind the chair', strength: 1.0, buildUp: 0.15 },
  // 1.1 (the plan's 0.8 never fainted anyone above Glass on one girl's tank: LA's simulator).
  hipSniff: { label: 'Hip sniff', strength: 1.1, buildUp: 0 },
  seatBox: { label: 'Seat box', strength: 0.8, buildUp: 0.35 },
  dutchOven: { label: 'Dutch oven', strength: 0.7, buildUp: 0.35 },
  fartBox: { label: 'Fart box', strength: 0.6, buildUp: 0.6 },
  gasMask: { label: 'Gas mask', strength: 0.9, buildUp: 0.6 },
  passing: { label: 'Passing fart', strength: 0.4, buildUp: 0 },
};

/** No fart for this long (s) and the concentration near zero: the meter recovers. */
export const RECOVER_AFTER = 8;
/** Meter points recovered per second once recovering. */
export const RECOVER_RATE = 1.2;
/** Concentration: what it adds per second (× k) and how fast it fades (time constant, s). */
const BUILD_K = 0.12;
const BUILD_FADE = 9;
export const FAINT_AT = 100;

/** One fart's stink: hit × position × food × (1 + 0.1 per earlier fart in the current run). */
export function stinkOf(zone: HitZone, position: PositionId, foodStink: number, runIndex: number): number {
  return HITS[zone].stink * POSITIONS[position].strength * foodStink * (1 + 0.1 * runIndex);
}

/** Meter points for a stink at a tolerance (free roam's sniff, the clinic's tests). */
export function meterGain(stink: number, tolerance: ToleranceId): number {
  return (stink * 100) / TOLERANCES[tolerance].meter;
}

/**
 * Balance (lane LC with lane LA's simulator): in a session a fart's stink reaches his meter at this share, so a session
 * lasts about a minute or two at Average (as built, 10 to 30 s). The rating games' stars use the stink as it is.
 */
export const SESSION_METER = 0.3;
/** Of a fart's meter gain, how much stays as build-up concentration (× the position's build-up; the plan's 10 × 0.25). */
export const BUILD_PER_GAIN = 2.5;

/** Meter points a session fart brings (his tolerance, the session's share). */
export function sessionGain(stink: number, tolerance: ToleranceId): number {
  return meterGain(stink, tolerance) * SESSION_METER;
}

export interface MeterState {
  meter: number;
  /** Build-up concentration (meter points per second before × k). */
  concentration: number;
  /** Seconds since the last fart reached him. */
  sinceFart: number;
}

export const freshMeter = (meter: number): MeterState => ({ meter, concentration: 0, sinceFart: 0 });

/** A fart reaches him (in a session). */
export function addFart(s: MeterState, stink: number, position: PositionId, tolerance: ToleranceId): MeterState {
  const gain = sessionGain(stink, tolerance);
  return {
    meter: Math.min(FAINT_AT, s.meter + gain),
    concentration: s.concentration + gain * POSITIONS[position].buildUp * BUILD_PER_GAIN,
    sinceFart: 0,
  };
}

/** Time passes in a session: build-up adds, the concentration fades, and after a long pause he recovers. */
export function tickMeter(s: MeterState, dt: number): MeterState {
  if (dt <= 0) return s;
  const build = s.concentration * BUILD_K * dt;
  const concentration = s.concentration * Math.exp(-dt / BUILD_FADE);
  const sinceFart = s.sinceFart + dt;
  const recovering = sinceFart >= RECOVER_AFTER && concentration < 0.5;
  const meter = Math.max(0, Math.min(FAINT_AT, s.meter + build - (recovering ? RECOVER_RATE * dt : 0)));
  return { meter, concentration: concentration < 0.01 ? 0 : concentration, sinceFart };
}

export const fainted = (s: Pick<MeterState, 'meter'>): boolean => s.meter >= FAINT_AT - 1e-6;

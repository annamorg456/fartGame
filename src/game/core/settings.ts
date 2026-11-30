// The game's settings (docs/GAME_PLAN.md §2, §7, §15; GAME_LANES LA 8): dress level, quality, volume, mouse
// sensitivity, invert Y, Auto timing for the bar, tutorial hints, the director on or off, whether she asks about going
// bare in a session (core/bareAsk.ts). Defaults, validation of a stored copy (a bad field falls back to its default,
// never the whole set), and the key list. Pure.
import type { LightingLook } from './daylight.ts';
import type { DressLevel } from './types.ts';

export type { LightingLook } from './daylight.ts';
export type QualityLevel = 'low' | 'medium' | 'high';

export interface Settings {
  /** 2: the house's light follows the clock (a version-1 copy held the night whatever the hour: it gets the cycle). */
  version: 2;
  /** Applied to the save (core/dress.ts keeps Bare inside sessions only). */
  dress: DressLevel;
  quality: QualityLevel;
  /** 0–1. */
  volume: number;
  /** 0.25–3 (1 = as built). */
  mouse: number;
  invertY: boolean;
  /** The bar times itself (for players who only want to watch). Off by default (§15.5). */
  autoBar: boolean;
  hints: boolean;
  /** Random events in free roam (the director). */
  events: boolean;
  /** The house's light: the clock's (core/daylight.ts; the user, 2026-11-30: "a day night cycle"), or one look held. */
  lighting: LightingLook;
  /** In a session, she asks once his meter passes 40 whether her underwear comes off (core/bareAsk.ts). */
  askBare: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 2, dress: 'dressed', quality: 'medium', volume: 0.8, mouse: 1, invertY: false, autoBar: false, hints: true, events: true, lighting: 'cycle',
  askBare: true,
};

const DRESS: readonly DressLevel[] = ['dressed', 'underwear', 'bare'];
const QUALITY: readonly QualityLevel[] = ['low', 'medium', 'high'];
const LIGHTING: readonly LightingLook[] = ['cycle', 'night', 'evening', 'day'];
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

/** A stored settings object, field by field (unknown or bad fields fall back to the defaults). */
export function parseSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const d = DEFAULT_SETTINGS;
  return {
    version: 2,
    dress: DRESS.includes(s.dress as DressLevel) ? (s.dress as DressLevel) : d.dress,
    quality: QUALITY.includes(s.quality as QualityLevel) ? (s.quality as QualityLevel) : d.quality,
    volume: num(s.volume, d.volume, 0, 1),
    mouse: num(s.mouse, d.mouse, 0.25, 3),
    invertY: bool(s.invertY, d.invertY),
    autoBar: bool(s.autoBar, d.autoBar),
    hints: bool(s.hints, d.hints),
    events: bool(s.events, d.events),
    lighting: s.version === 2 && LIGHTING.includes(s.lighting as LightingLook) ? (s.lighting as LightingLook) : d.lighting,
    askBare: bool(s.askBare, d.askBare),
  };
}

export function withSetting<K extends keyof Settings>(s: Settings, key: K, value: Settings[K]): Settings {
  return parseSettings({ ...s, [key]: value });
}

/** The mouse delta after sensitivity and invert Y. */
export function mouseDelta(s: Pick<Settings, 'mouse' | 'invertY'>, dx: number, dy: number): { dx: number; dy: number } {
  return { dx: dx * s.mouse, dy: dy * s.mouse * (s.invertY ? -1 : 1) };
}

/** The key list (settings screen and docs). */
export const KEYS: ReadonlyArray<readonly [string, string]> = [
  ['W A S D', 'Walk'], ['Shift', 'Sneak'], ['Mouse (click the view)', 'Look around'], ['V', 'POV / camera behind him (sessions: film cameras / POV)'],
  ['E', 'Use, talk, give food'], ['F', 'Sniff (when she farts)'], ['T (hold)', 'Fast-forward the clock (free roam)'], ['Space / Enter', 'Stop the bar\'s cursor (sessions)'], ['1 – 4', 'Pick a dialog choice'],
  ['P', 'Phone: the delivery app (chapter 2 on)'], ['Esc', 'Menu: goals, settings, keys'],
];

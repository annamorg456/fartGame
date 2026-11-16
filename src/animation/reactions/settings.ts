// QR7 (SPEC §43.7): the settings of exposure reactions. Per fart marker (`SceneEvent.reactions`): on once "Add
// reactions to nearby characters" ran (absent = off, so older scenes and templates stay as they were), its seed
// (Reroll), a strength 0–2 and the comic extras it allows. Per character (`CharacterEntity.smell`): whether it reacts at
// all, its personality (Auto = a stable pick from its id) and a sensitivity 0–2. Only values that differ from the
// defaults are stored. Pure.
import type { PersonalityChoice } from './ladder.ts';
import { PERSONALITIES } from './ladder.ts';

export const SMELL_EXTRAS = ['green', 'tears', 'crossed', 'lines', 'hair', 'daze'] as const;
export type SmellExtra = (typeof SMELL_EXTRAS)[number];

export const SMELL_EXTRA_LABELS: Readonly<Record<SmellExtra, string>> = {
  green: 'Face turns green', tears: 'Watering eyes', crossed: 'Crossed eyes', lines: 'Stink lines round the head',
  hair: 'Hair blown back', daze: 'Dazed sway after',
};

export interface SmellReactionSettings {
  enabled: boolean;
  seed: number;
  /** 0–2: scales how strong the smell reads (× every reaction's level). */
  strength: number;
  extras: SmellExtra[];
}

export type StoredSmellReactions = Partial<SmellReactionSettings> & { seed: number };

export const STRENGTH_RANGE = [0, 2] as const;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** An event's reaction settings, or null when it has none (never switched on). */
export function smellReactionsOf(event: { reactions?: StoredSmellReactions | undefined }): SmellReactionSettings | null {
  const r = event.reactions;
  if (!r) return null;
  const extras = Array.isArray(r.extras) ? SMELL_EXTRAS.filter((x) => r.extras!.includes(x)) : [];
  return {
    enabled: r.enabled !== false,
    seed: Number.isFinite(r.seed) ? Math.max(0, Math.floor(r.seed)) : 0,
    strength: typeof r.strength === 'number' && Number.isFinite(r.strength) ? clamp(r.strength, STRENGTH_RANGE[0], STRENGTH_RANGE[1]) : 1,
    extras,
  };
}

/** Only the values that differ from the defaults (on, strength 1, no extras); the seed always. */
export function storedSmellReactions(s: Partial<SmellReactionSettings> & { seed: number }): StoredSmellReactions {
  const full = smellReactionsOf({ reactions: s }) ?? { enabled: true, seed: 0, strength: 1, extras: [] };
  const out: StoredSmellReactions = { seed: full.seed };
  if (!full.enabled) out.enabled = false;
  if (Math.abs(full.strength - 1) > 1e-6) out.strength = Math.round(full.strength * 100) / 100;
  if (full.extras.length) out.extras = full.extras;
  return out;
}

export interface SmellProfile {
  /** Reacts to smells at all. */
  enabled: boolean;
  personality: PersonalityChoice;
  /** 0–2 (× the concentration it smells). */
  sensitivity: number;
}

export const DEFAULT_SMELL_PROFILE: Readonly<SmellProfile> = { enabled: true, personality: 'auto', sensitivity: 1 };

export function smellProfileOf(entity: { smell?: Partial<SmellProfile> | undefined }): SmellProfile {
  const s = entity.smell ?? {};
  const personality = s.personality && (s.personality === 'auto' || (PERSONALITIES as readonly string[]).includes(s.personality)) ? s.personality : 'auto';
  return {
    enabled: s.enabled !== false,
    personality,
    sensitivity: typeof s.sensitivity === 'number' && Number.isFinite(s.sensitivity) ? clamp(s.sensitivity, 0, 2) : 1,
  };
}

/** The stored form (undefined = the defaults). */
export function storedSmellProfile(p: Partial<SmellProfile>): Partial<SmellProfile> | undefined {
  const full = smellProfileOf({ smell: p });
  const out: Partial<SmellProfile> = {};
  if (!full.enabled) out.enabled = false;
  if (full.personality !== 'auto') out.personality = full.personality;
  if (Math.abs(full.sensitivity - 1) > 1e-6) out.sensitivity = Math.round(full.sensitivity * 100) / 100;
  return Object.keys(out).length ? out : undefined;
}

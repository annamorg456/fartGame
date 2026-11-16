// QR7 (SPEC §43.7): the graded smell ladder. From a character's exposure (arrival, peak, time above the notice level)
// and personality, one reaction: notice (head turn, sniff) → nose wrinkle → gag → cough → fan → step away or flee →
// faint; or holding breath (cheek puff, reddening face) or investigating (the sniff check: lean in, inhale, recoil)
// instead. The level is logarithmic in the peak concentration (smell is perceived that way) plus a little for a long
// exposure, scaled by the character's sensitivity and the event's strength. Personalities shift the level and swap
// rungs (a curious one sniffs first, a stoic one holds the breath, an amused one laughs, a dramatic one overdoes it).
// The pick is seeded by the event's reaction seed and the character. Pure.
import { hash01 } from '../../particles/hash.ts';
import { type Exposure, NOTICE_LEVEL } from './exposure.ts';

export const SMELL_RUNGS = ['notice', 'wrinkle', 'gag', 'cough', 'fan', 'flee', 'faint'] as const;
export type SmellRung = (typeof SMELL_RUNGS)[number];
export type SmellAction = SmellRung | 'hold' | 'investigate' | 'laugh';

export const SMELL_ACTION_LABELS: Readonly<Record<SmellAction, string>> = {
  notice: 'Notices', wrinkle: 'Nose wrinkle', gag: 'Gags', cough: 'Coughs', fan: 'Fans the air', flee: 'Steps away',
  faint: 'Faints', hold: 'Holds breath', investigate: 'Sniff check', laugh: 'Laughs',
};

/** Level (log2 of the peak over the notice level, plus the long-exposure bonus) where each rung starts. */
export const RUNG_LEVELS: Readonly<Record<SmellRung, number>> = {
  notice: 0, wrinkle: 1.4, gag: 2.8, cough: 3.6, fan: 4.4, flee: 5.4, faint: 7,
};

export const PERSONALITIES = ['sensitive', 'stoic', 'curious', 'dramatic', 'amused'] as const;
export type Personality = (typeof PERSONALITIES)[number];
export type PersonalityChoice = 'auto' | Personality;

export const PERSONALITY_LABELS: Readonly<Record<Personality, string>> = {
  sensitive: 'Sensitive', stoic: 'Stoic', curious: 'Curious', dramatic: 'Dramatic', amused: 'Amused',
};
export const PERSONALITY_HINTS: Readonly<Record<Personality, string>> = {
  sensitive: 'Smells it sooner and reacts harder',
  stoic: 'Reacts less; holds the breath instead of gagging',
  curious: 'Always sniffs to check first (up to a cough)',
  dramatic: 'Overdoes it: one rung higher, faints sooner',
  amused: 'Laughs at a mild one',
};

/** Sensitivity factor on the concentration and reaction latency (s) per personality. */
const TRAITS: Readonly<Record<Personality, { sense: number; latency: [number, number] }>> = {
  sensitive: { sense: 1.45, latency: [0.12, 0.3] },
  stoic: { sense: 0.6, latency: [0.35, 0.7] },
  curious: { sense: 1, latency: [0.2, 0.45] },
  dramatic: { sense: 1.3, latency: [0.1, 0.25] },
  amused: { sense: 0.9, latency: [0.2, 0.45] },
};
/** Auto personality weights (stable per character). */
const AUTO_WEIGHTS: ReadonlyArray<[Personality, number]> = [['sensitive', 0.24], ['stoic', 0.2], ['curious', 0.2], ['dramatic', 0.2], ['amused', 0.16]];

/** A stable number from a string (FNV-1a). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The personality of a character (its choice, else a stable pick from its id). */
export function personalityOf(characterId: string, choice: PersonalityChoice | undefined): Personality {
  if (choice && choice !== 'auto' && (PERSONALITIES as readonly string[]).includes(choice)) return choice;
  let u = hash01(hashString(characterId), 0, 71);
  for (const [p, w] of AUTO_WEIGHTS) {
    if (u < w) return p;
    u -= w;
  }
  return 'curious';
}

/** How strong a preset smells for its amount of gas (a silent one is the worst). */
export const PRESET_POTENCY: Readonly<Record<string, number>> = {
  'fart-puff': 1, 'big-cloud': 1.15, 'silent-deadly': 2.2, trail: 1.3, 'stink-lines': 1.4, 'lingering-wisp': 0.8,
};
export const potencyOf = (presetId: string): number => PRESET_POTENCY[presetId] ?? 1;

/** The smell level of an exposure for a sensitivity (≤ 0: not noticed). */
export function smellLevel(e: Pick<Exposure, 'peak' | 'duration'>, sensitivity: number): number {
  const c = e.peak * Math.max(0, sensitivity);
  if (!(c > NOTICE_LEVEL * 0.999)) return -1;
  return Math.log2(c / NOTICE_LEVEL) + 0.5 * Math.min(2, e.duration / 3);
}

/** The highest rung a level reaches (null below notice). */
export function rungOf(level: number): SmellRung | null {
  let out: SmellRung | null = null;
  for (const r of SMELL_RUNGS) if (level >= RUNG_LEVELS[r]) out = r;
  return out;
}

export interface LadderContext {
  /** Posture-safe (§43.7): lying or resting on another character keeps the base pose (no flee). */
  safe: boolean;
  /** Free to walk away (standing, not attached) or to jump up (seated). */
  canFlee: boolean;
  /** Seated (the faint clip slumps on a seat). */
  seated: boolean;
}

export interface LadderPick {
  action: SmellAction;
  /** The rung the exposure reached (before personality swaps). */
  rung: SmellRung;
  level: number;
  /** 0–1.5: how hard the reaction plays (blocks' weight and the body's scale). */
  intensity: number;
  personality: Personality;
  /** Seconds from the arrival to the reaction. */
  latency: number;
}

/**
 * The reaction to an exposure: the rung its level reaches (× the personality's and the character's sensitivity and the
 * event's strength), then the personality's swaps; flee becomes fan when the character cannot leave. Null: not noticed.
 */
export function pickReaction(e: Exposure, o: {
  personality: Personality; sensitivity: number; strength: number; seed: number; characterId: string; ctx: LadderContext;
}): LadderPick | null {
  if (e.arrival === null) return null;
  const trait = TRAITS[o.personality];
  const level = smellLevel(e, trait.sense * o.sensitivity * o.strength);
  let rung = rungOf(level);
  if (!rung) return null;
  const h = hashString(o.characterId);
  const u = (ch: number): number => hash01(o.seed ^ h, 7, ch);
  const index = SMELL_RUNGS.indexOf(rung);
  // Dramatic: one rung higher from the wrinkle up.
  if (o.personality === 'dramatic' && index >= 1) rung = SMELL_RUNGS[Math.min(SMELL_RUNGS.length - 1, index + 1)]!;
  let action: SmellAction = rung;
  const i = SMELL_RUNGS.indexOf(rung);
  if (o.personality === 'curious' && i <= 3) action = 'investigate';
  else if (o.personality === 'stoic' && i >= 2 && i <= 4 && u(2) < 0.65) action = 'hold';
  else if (o.personality === 'amused' && i <= 3 && u(3) < 0.6) action = 'laugh';
  else if (o.personality !== 'curious' && i <= 1 && u(4) < 0.18) action = 'investigate';
  else if (i >= 2 && i <= 3 && u(5) < 0.12) action = 'hold';
  if (action === 'flee' && (o.ctx.safe || !o.ctx.canFlee)) action = 'fan';
  const span = i + 1 < SMELL_RUNGS.length ? RUNG_LEVELS[SMELL_RUNGS[i + 1]!] - RUNG_LEVELS[rung] : 1.5;
  const within = Math.max(0, Math.min(1, (level - RUNG_LEVELS[rung]) / Math.max(0.1, span)));
  const intensity = Math.round(Math.min(1.5, 0.55 + 0.12 * i + 0.3 * within) * 1000) / 1000;
  const latency = Math.round((trait.latency[0] + u(6) * (trait.latency[1] - trait.latency[0])) * 1000) / 1000;
  return { action, rung, level: Math.round(level * 1000) / 1000, intensity, personality: o.personality, latency };
}

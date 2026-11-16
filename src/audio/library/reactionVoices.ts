// Automatic voices (follow-up #38): what a character says when it reacts. A smell reaction (QR7's ladder) sniffs,
// says "ugh", gags, coughs, gasps when a held breath runs out, or laughs; a woman's fart performance (QR6) adds a
// giggle, a relieved sigh or a surprised gasp by its style. Cues name a voice kind; the app maps it to a recorded
// category of the character's sex (catalog.ts `voiceCategory`) and plays it at the head. Pure and seeded.
import type { SmellPlan } from '../../animation/reactions/smellBlocks.ts';
import type { FartStyle } from '../../animation/fartPerformance/styles.ts';
import type { VoiceKind } from './catalog.ts';

export interface VoiceCue {
  /** Stable within its source (event + character + part): the clip id is built from it. */
  key: string;
  characterId: string;
  kind: VoiceKind;
  /** Scene seconds. */
  t: number;
  seed: number;
  /** 0–1 on top of the category's volume. */
  volume: number;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** A seeded 0–1 from a seed and a channel (mulberry32 step). */
export function unit(seed: number, channel: number): number {
  let x = (Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

/** The hold reaction's length (as smellBlocks.ts: the gasp lands at its end). */
const holdLength = (exposed: number): number => Math.min(5.5, Math.max(2.2, exposed + 0.8));

/** Voice cues of one smell reaction. */
export function smellVoiceCues(plan: SmellPlan): VoiceCue[] {
  const s = plan.start;
  const k = plan.pick.intensity;
  const seed = plan.seed >>> 0;
  const base = `sm~${plan.eventId}~${plan.characterId}`;
  const out: VoiceCue[] = [];
  const cue = (part: string, kind: VoiceKind, t: number, volume: number): void => {
    out.push({ key: `${base}~${part}`, characterId: plan.characterId, kind, t: r3(Math.max(0, t)), seed: (seed + 7919 * (out.length + 1)) >>> 0, volume: r3(Math.min(1, volume)) });
  };
  const loud = Math.min(1, 0.55 + 0.35 * k);
  switch (plan.pick.action) {
    case 'notice':
      cue('v0', 'sniff', s + 0.1, 0.7);
      if (k > 0.7) cue('v1', 'sniff', s + 0.75, 0.6);
      break;
    case 'wrinkle':
      cue('v0', 'sniff', s, 0.6);
      cue('v1', 'disgust', s + 0.45, 0.6 + 0.2 * k);
      break;
    case 'gag':
      cue('v0', 'gag', s + 0.2, loud);
      break;
    case 'cough':
      cue('v0', 'cough', s + 0.05, loud);
      break;
    case 'fan':
      cue('v0', 'disgust', s + 0.1, loud);
      if (k > 0.9) cue('v1', 'cough', s + 1.1, 0.7);
      break;
    case 'flee':
      cue('v0', plan.seated ? 'gasp' : 'disgust', s, loud);
      break;
    case 'faint':
      cue('v0', 'gasp', s + 0.05, loud);
      cue('v1', 'sigh', s + 1.2, 0.7);
      break;
    case 'hold':
      cue('v0', 'gasp', s + holdLength(plan.exposed) - 0.25, loud);
      break;
    case 'investigate': {
      cue('v0', 'sniff', s + 0.6, 0.65);
      cue('v1', 'sniff', s + 1.05, 0.7);
      const strong = plan.pick.rung !== 'notice' && plan.pick.rung !== 'wrinkle';
      if (strong) cue('v2', 'cough', s + 1.75, loud);
      else cue('v2', k >= 0.75 ? 'disgust' : 'hmm', s + 1.5, 0.65);
      break;
    }
    case 'laugh':
      cue('v0', k >= 0.8 ? 'laugh' : 'chuckle', s + 0.35, 0.75);
      break;
  }
  return out;
}

/** What a farter says after her fart, per style: [kind, chance] (none = stays quiet). */
const AFTER_FART: Readonly<Record<FartStyle, ReadonlyArray<readonly [VoiceKind, number]>>> = {
  sneaky: [['giggle', 0.25]],
  proud: [['giggle', 0.55], ['chuckle', 0.3]],
  strained: [['sigh', 0.6]],
  surprised: [['gasp', 0.6], ['giggle', 0.3]],
  relieved: [['sigh', 0.7]],
  squeaker: [['giggle', 0.65]],
  blame: [['chuckle', 0.3]],
};

/**
 * The farter's voice after a fart (none when the performance is off or the seeded chance says so): a gasp right at
 * the fart, the rest once the gas is out (the aftermath).
 */
export function performanceVoiceCues(o: {
  eventId: string; characterId: string; style: FartStyle; t: number; start: number; phases: readonly number[]; seed: number;
}): VoiceCue[] {
  const options = AFTER_FART[o.style];
  const roll = unit(o.seed, 11);
  let acc = 0;
  for (const [kind, chance] of options) {
    acc += chance;
    if (roll >= acc) continue;
    const [anticipation = 0, action = 0, release = 0] = o.phases;
    const t = kind === 'gasp' ? o.t + 0.1 : o.start + anticipation + action + Math.min(release, 0.35);
    return [{ key: `fp~${o.eventId}~v0`, characterId: o.characterId, kind, t: r3(Math.max(0, t)), seed: (o.seed ^ 0x5bd1e995) >>> 0, volume: kind === 'sigh' ? 0.7 : 0.8 }];
  }
  return [];
}

/** Voice kinds whose recordings open the mouth, with how far (sniffs, hums and sleep breathing keep it closed). */
export const MOUTH_OPEN: Readonly<Partial<Record<VoiceKind, number>>> = {
  giggle: 0.45, chuckle: 0.4, laugh: 0.8, gasp: 0.6, yawn: 1, cough: 0.55, gag: 0.7, disgust: 0.4, sigh: 0.3,
};

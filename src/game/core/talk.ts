// The talk cycle (docs/GAME_FEEDBACK.md 2 and 8, the user, 2026-11-29: "no matter what she says, the options are
// always 'what you feel like eating' 'you look nice today'", "if i complete a cycle of talk, it then stands up and
// farts", "i have a storm coming" / "don't worry, i won't get mad at a bit of gas"). Pure: which topic she opens with,
// which replies fit it, and whether the talk ends in her storm. The dialog itself is world/talk.ts.
//
// The cycle: her opener (by her gas and mood) -> his reply (a set that fits the opener) -> her answer to it -> with gas
// (STORM_GAS and up, never the sister): "I have a storm coming" -> his reply -> her last word -> she gets up and farts;
// without gas: she says she is empty (feed her) and he closes the talk. A gassy opener goes straight to the storm.
import type { GirlId } from './contracts.ts';
import type { Rand } from './random.ts';

/** What she opens a talk with. */
export type TalkTopic = 'greet' | 'hungry' | 'happy' | 'gassy' | 'sister';

/** Where a reply takes the talk. */
export type ReplyNext = 'day' | 'compliment' | 'tease' | 'food' | 'storm' | 'storm_ok' | 'storm_dare' | 'storm_hold' | 'bye';

export interface ReplyOption {
  label: string;
  next: ReplyNext;
}

/** A set of replies: `options`, of which the first `keep` are always offered (the rest fill up to three at random). */
export interface ReplySet {
  keep: number;
  options: readonly ReplyOption[];
}

/**
 * Her gas from which a talk can end in the storm (she gets up and farts), and the chance it does at that gas and at a
 * full tank (in between, in proportion). The user, 2026-11-29: "she farts now too much, just two dialogues and already
 * a fart": a storm is a moment, not the end of every talk.
 */
export const STORM_GAS = 55;
export const STORM_CHANCE_LOW = 0.3;
export const STORM_CHANCE_FULL = 0.75;
/** Game minutes after a storm before a talk can end in another. */
export const STORM_COOLDOWN = 120;
/** Her gas from which she opens a talk with a gassy hint (she warns; he can still change the subject). */
export const GASSY_GAS = 80;

/** The topic she opens with: the sister has her own; then gas, then hunger, then mood. */
export function topicFor(girl: GirlId, gas: number, mood: number): TalkTopic {
  if (girl === 'chiara') return 'sister';
  if (gas >= GASSY_GAS) return 'gassy';
  if (gas < 20) return 'hungry';
  if (mood >= 70) return 'happy';
  return 'greet';
}

/** The line pool key of her opener for a topic. */
export function openerKey(topic: TalkTopic, mood: number): string {
  switch (topic) {
    case 'sister':
      return mood >= 65 ? 'talk' : 'greet';
    case 'gassy':
      return 'talk_gassy';
    case 'hungry':
      return 'talk_hungry';
    case 'happy':
      return 'talk_happy';
    default:
      return 'greet';
  }
}

/**
 * Whether the talk ends in her storm: never the sister (she never farts), never within STORM_COOLDOWN of the last one,
 * and from STORM_GAS on only by chance (more likely the fuller she is). `roll` is a number in [0, 1).
 */
export function endsInStorm(girl: GirlId, gas: number, sinceLast: number, roll: number): boolean {
  if (girl === 'chiara' || gas < STORM_GAS || sinceLast < STORM_COOLDOWN) return false;
  const k = Math.min(1, (gas - STORM_GAS) / (100 - STORM_GAS));
  return roll < STORM_CHANCE_LOW + (STORM_CHANCE_FULL - STORM_CHANCE_LOW) * k;
}

/**
 * Up to `count` replies from a set: the first `keep` options always, the rest picked at random (no repeats), in a
 * shuffled order with the kept ones first. Deterministic for a given `r`.
 */
export function pickReplies(set: ReplySet, r: Rand, count = 3): ReplyOption[] {
  const kept = set.options.slice(0, set.keep);
  const pool = set.options.slice(set.keep);
  const out = [...kept];
  const left = [...pool];
  while (out.length < count && left.length) {
    const i = Math.floor(r() * left.length);
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

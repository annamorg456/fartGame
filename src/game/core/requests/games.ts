// The smaller requests (docs/GAME_PLAN.md §8): guess what I ate, the sniff challenge, the smell clinic (tolerance
// training), box roulette and laundry roulette, hide and seek, truth or dare. Their set-ups (seeded), the checks and
// the rewards. The screens are in ui/requests. Pure.
import type { FartGirlId } from '../contracts.ts';
import type { Rand } from '../random.ts';
import { meterGain } from '../stink.ts';
import type { FoodId, ToleranceId } from '../types.ts';
import { FOOD_IDS } from '../../data/foods.ts';
import { GIRLS } from '../../data/girls.ts';
import { DARES, type Dare, HIDING_SPOTS, SMELL_CLUES, TRUTHS, type Truth } from '../../data/requests/texts.ts';

const shuffle = <T>(list: readonly T[], r: Rand): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

// ---- Guess what I ate ----

export interface GuessSetup {
  girl: FartGirlId;
  truth: FoodId;
  options: FoodId[];
  clue: string;
}

/**
 * Her food (her gas's flavour, or one she secretly ate: never the one she refuses) among 3 other foods, in a random
 * order, with a smell clue.
 */
export function guessSetup(girl: FartGirlId, flavour: FoodId | null, r: Rand, count = 4): GuessSetup {
  const eats = FOOD_IDS.filter((f) => f !== GIRLS[girl].taste.refuses);
  const truth = flavour ?? eats[Math.floor(r() * eats.length)]!;
  const others = shuffle(FOOD_IDS.filter((f) => f !== truth), r).slice(0, count - 1);
  const clues = SMELL_CLUES[truth];
  return { girl, truth, options: shuffle([truth, ...others], r), clue: clues[Math.floor(r() * clues.length)]! };
}

export const GUESS_REWARD = { right: 8, wrong: 2 } as const;

// ---- Sniff challenge ----

export interface SniffRound {
  truth: FartGirlId;
  options: FartGirlId[];
}

/** `rounds` blindfolded rounds among the girls in it (at least two). */
export function sniffRounds(girls: readonly FartGirlId[], rounds: number, r: Rand): SniffRound[] {
  return Array.from({ length: rounds }, () => ({ truth: girls[Math.floor(r() * girls.length)]!, options: shuffle(girls, r) }));
}

export function sniffScore(rounds: readonly SniffRound[], picks: readonly (FartGirlId | null)[]): { right: number; score: number; won: boolean } {
  const right = rounds.filter((x, i) => picks[i] === x.truth).length;
  const score = rounds.length ? Math.round((right / rounds.length) * 100) : 0;
  return { right, score, won: right * 2 > rounds.length };
}

// ---- The smell clinic (tolerance training) ----

export type Breath = 'deep' | 'shallow';

/** The three tests' stink, rising. */
export const CLINIC_TESTS: readonly number[] = [14, 22, 32];

export interface ClinicState {
  test: number;
  meter: number;
  training: number;
  fainted: boolean;
}

export const clinicStart = (meter: number): ClinicState => ({ test: 0, meter, training: 0, fainted: false });

/**
 * One test: deep breaths take 30 % more and train more (+4), shallow ones take 30 % less (+1). His tolerance and the
 * training he already has soften it. Surviving all three adds a bonus +4. A faint ends it (the nurses note +2).
 */
export function clinicBreathe(s: ClinicState, breath: Breath, tolerance: ToleranceId, trained: number): ClinicState {
  if (s.fainted || s.test >= CLINIC_TESTS.length) return s;
  const k = breath === 'deep' ? 1.3 : 0.7;
  const gain = meterGain(CLINIC_TESTS[s.test]! * k, tolerance) * (100 / (100 + trained));
  const meter = s.meter + gain;
  const fainted = meter >= 100;
  let training = s.training + (fainted ? 2 : breath === 'deep' ? 4 : 1);
  const test = s.test + 1;
  if (!fainted && test === CLINIC_TESTS.length) training += 4;
  return { test, meter: Math.min(100, meter), training, fainted };
}

export const clinicDone = (s: ClinicState): boolean => s.fainted || s.test >= CLINIC_TESTS.length;

// ---- Box roulette, laundry roulette ----

export interface Roulette {
  kind: 'box' | 'laundry';
  /** How many to pick from. */
  size: number;
  /** Box: the loaded box (a fart in his face). Laundry: the clean pile (the others stink). */
  special: number;
}

export function rouletteSetup(kind: Roulette['kind'], r: Rand): Roulette {
  const size = kind === 'box' ? 3 : 4;
  return { kind, size, special: Math.floor(r() * size) };
}

export interface RouletteResult {
  won: boolean;
  /** His meter goes up this much (the loaded box, a stinky pile). */
  meter: number;
  /** A food for the fridge when he wins. */
  food: FoodId | null;
  mood: number;
}

export function roulettePick(rl: Roulette, pick: number, r: Rand): RouletteResult {
  const hitSpecial = pick === rl.special;
  const won = rl.kind === 'box' ? !hitSpecial : hitSpecial;
  const food = won ? FOOD_IDS[Math.floor(r() * FOOD_IDS.length)]! : null;
  return { won, meter: won ? 0 : rl.kind === 'box' ? 18 : 8, food, mood: won ? 3 : 6 };
}

// ---- Hide and seek ----

/** The seeker's turns: she finds him after his spot's turns (sometimes one sooner). Always found. */
export function seekTurns(spot: string, r: Rand): number {
  const holds = HIDING_SPOTS.find((s) => s.id === spot)?.holds ?? 1;
  return Math.max(1, holds - (r() < 0.3 ? 1 : 0));
}

// ---- Truth or dare ----

export type TodCard = { kind: 'truth'; truth: Truth } | { kind: 'dare'; dare: Dare };

/** A card for a pick (never the same as the last of its kind). */
export function todCard(kind: 'truth' | 'dare', r: Rand, last: string | null): TodCard {
  if (kind === 'truth') {
    const list = TRUTHS.filter((t) => t.q !== last);
    return { kind, truth: list[Math.floor(r() * list.length)]! };
  }
  const list = DARES.filter((d) => d.text !== last);
  return { kind, dare: list[Math.floor(r() * list.length)]! };
}

/** Three rounds; every dare taken opens its position. */
export const TOD_ROUNDS = 3;

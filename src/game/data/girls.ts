// The girls' profiles (docs/GAME_PLAN.md §6, §9; GAME_LANES LA 2): who they are, how they take food, their signature
// fart, how their mood moves, when the story brings them in. Their 3D looks are LB's (data/girlLooks.ts); the hair here
// matches them (the portraits read the 3D looks), the accent colours are only for the screens. Everyone is 20 to 26 with long, women-fitted hair.
// Chiara is the sister: story only, never in a session, a sniff or a fart scene (she has no signature fart).
import type { ChapterId, GirlId, Personality } from '../core/contracts.ts';
import type { FoodId } from '../core/types.ts';
import { type FartKind, SOPHIE_TASTE, type Taste } from './foods.ts';

export type HairStyle = 'loose' | 'braid' | 'ponytail';

/** What moves her mood (points, before the 0–100 clamp). */
export interface MoodRules {
  /** He fed her something (a favourite adds `favourite` on top). */
  fed: number;
  favourite: number;
  /** He offered the food she refuses. */
  refused: number;
  /** He sniffed her fart (the cut scene). */
  sniffed: number;
  /** A session ended with him passed out, or he survived it. */
  faint: number;
  survived: number;
  /** He ignored her fart (the prompt ran out). */
  ignored: number;
  /** A nice word in a talk (at most once in two game hours). */
  compliment: number;
  /** Where her mood drifts back to overnight. */
  baseline: number;
}

export interface GirlProfile {
  id: GirlId;
  name: string;
  age: number;
  personality: Personality;
  /** One line on who she is (the story's bible). */
  role: string;
  taste: Taste;
  /** Her signature kind (weighted up in her farts); null for the sister. */
  signature: FartKind | null;
  mood: MoodRules;
  /** The chapter she first shows up in. */
  chapter: Exclude<ChapterId, 'free'>;
  /** Screens only: an accent colour, her hair colour and style for the portrait. */
  color: string;
  hair: string;
  hairStyle: HairStyle;
}

const mood = (o: Partial<MoodRules>): MoodRules => ({
  fed: 4, favourite: 6, refused: -3, sniffed: 6, faint: 12, survived: 4, ignored: -1, compliment: 4, baseline: 60, ...o,
});

export const GIRLS: Readonly<Record<GirlId, GirlProfile>> = {
  sophie: {
    id: 'sophie', name: 'Sophie', age: 24, personality: 'teaser',
    role: 'Your girlfriend. Teasing, warm, always one step ahead of you.',
    taste: SOPHIE_TASTE, signature: 'long', mood: mood({ baseline: 62 }), chapter: 1,
    color: '#e98aa6', hair: '#d8b57d', hairStyle: 'loose',
  },
  chiara: {
    id: 'chiara', name: 'Chiara', age: 22, personality: 'sister',
    role: 'Your sister, staying for a while. Invites her friends, sets things up, leaves the room when it starts.',
    taste: { favourites: ['fizzy', 'broccoli'], refuses: 'garlic' }, signature: null,
    mood: mood({ sniffed: 0, faint: 0, survived: 0, ignored: 0, baseline: 58 }), chapter: 1,
    color: '#8fb8e8', hair: '#5a3a22', hairStyle: 'loose',
  },
  kiki: {
    id: 'kiki', name: 'Kiki', age: 21, personality: 'chaotic',
    role: 'Chiara\'s loudest friend. No plan, all momentum.',
    taste: { favourites: ['fizzy', 'beans'], refuses: 'broccoli' }, signature: 'sputter',
    mood: mood({ fed: 5, ignored: -2, baseline: 66 }), chapter: 2,
    color: '#f2b544', hair: '#e9e1cd', hairStyle: 'braid',
  },
  elena: {
    id: 'elena', name: 'Elena', age: 25, personality: 'competitive',
    role: 'Chiara\'s gym friend. Keeps score of everything, especially this.',
    taste: { favourites: ['shake', 'eggs'], refuses: 'fizzy' }, signature: 'deadly',
    mood: mood({ faint: 16, survived: 0, baseline: 58 }), chapter: 2,
    color: '#d35d4f', hair: '#7e3b22', hairStyle: 'loose',
  },
  maya: {
    id: 'maya', name: 'Maya', age: 20, personality: 'shy',
    role: 'Chiara\'s quiet friend. Blushes first, sneaky silent ones after.',
    taste: { favourites: ['cheese', 'garlic'], refuses: 'curry' }, signature: 'silent',
    mood: mood({ sniffed: 8, compliment: 6, ignored: -3, baseline: 55 }), chapter: 2,
    color: '#9b86d6', hair: '#171414', hairStyle: 'ponytail',
  },
};

export const girlName = (id: GirlId): string => GIRLS[id].name;

/** Her taste for a food: 'favourite', 'refuses' or 'ok'. */
export function tasteOf(id: GirlId, food: FoodId): 'favourite' | 'refuses' | 'ok' {
  const t = GIRLS[id].taste;
  if (t.refuses === food) return 'refuses';
  return t.favourites.includes(food) ? 'favourite' : 'ok';
}

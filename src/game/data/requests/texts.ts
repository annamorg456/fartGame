// The requests' words (docs/GAME_PLAN.md §8; GAME_LANES LA 6): how each food smells (clues for "guess what I ate"),
// the rating words for contest training and which fart kinds they fit, the hiding spots, the truths and the dares.
import type { FoodId } from '../../core/types.ts';
import type { FartKind } from '../foods.ts';

/** What a food's gas smells like (his sniff, the clue). */
export const SMELL_CLUES: Readonly<Record<FoodId, readonly string[]>> = {
  beans: ['Earthy. Heavy. It just keeps coming.', 'Warm and long, like a slow cloud.'],
  eggs: ['Sulphur. Pure sulphur. Silent but brutal.', 'Rotten-sweet and sharp. Your eyes water.'],
  broccoli: ['Green and cabbagey. Lots of small puffs.', 'Like a vegetable drawer left closed for a week.'],
  fizzy: ['Barely a smell. Mostly noise. Squeaky.', 'Sweet and light, it pops and is gone.'],
  cheese: ['Deep, ripe and nutty. A rumble you feel.', 'Like a cheese shop in summer.'],
  garlic: ['Garlic. Unmistakable. Wet and warm.', 'Onion-sharp, it clings to your clothes.'],
  shake: ['Thick and milky. Protein. Gym bag energy.', 'Sour-milky, heavy, it sits in the air.'],
  curry: ['Spicy and sputtery. A little bit of everything.', 'Warm spices, then something much worse.'],
};

export type RatingWord = 'deep' | 'long' | 'sneaky' | 'squeaky' | 'wet' | 'sputtery' | 'puffy';
export const RATING_WORDS: readonly RatingWord[] = ['deep', 'long', 'sneaky', 'squeaky', 'wet', 'sputtery', 'puffy'];

/** The word that fits each fart kind best, and the near ones (half marks). */
export const KIND_WORD: Readonly<Record<FartKind, { word: RatingWord; near: readonly RatingWord[] }>> = {
  deadly: { word: 'deep', near: ['long'] },
  long: { word: 'long', near: ['deep'] },
  silent: { word: 'sneaky', near: [] },
  squeak: { word: 'squeaky', near: ['puffy'] },
  puff: { word: 'puffy', near: ['squeaky'] },
  wet: { word: 'wet', near: ['sputtery'] },
  sputter: { word: 'sputtery', near: ['wet'] },
};

/** How a fart kind sounds (the screens' description when there is no 3D session to watch). */
export const KIND_SOUND: Readonly<Record<FartKind, string>> = {
  deadly: 'A deep, slow rumble that shakes the floor.',
  long: 'A long, low one that just does not stop.',
  silent: 'Nothing. Silence. Then the smell arrives.',
  squeak: 'A short, high squeak.',
  puff: 'A soft little puff.',
  wet: 'A warm, wet-sounding one.',
  sputter: 'A sputtering burst, like an old motorbike.',
};

export interface HidingSpot {
  id: string;
  label: string;
  /** How many seeking turns it holds, before she finds you (you will be found). */
  holds: number;
}

export const HIDING_SPOTS: readonly HidingSpot[] = [
  { id: 'closet', label: 'The bedroom closet', holds: 1 },
  { id: 'bed', label: 'Under the bed', holds: 2 },
  { id: 'couch', label: 'Behind the couch', holds: 2 },
  { id: 'shower', label: 'In the shower, curtain closed', holds: 3 },
];

export interface Truth {
  q: string;
  answers: ReadonlyArray<{ label: string; mood: number; reply: string }>;
}

export const TRUTHS: readonly Truth[] = [
  {
    q: 'Truth: whose was the worst you\'ve ever smelled?',
    answers: [
      { label: 'Yours. Obviously.', mood: 6, reply: 'Correct answer.' },
      { label: 'I can\'t choose.', mood: 1, reply: 'Coward. Cute, but coward.' },
      { label: 'Elena\'s.', mood: -2, reply: 'Wow. Okay. Noted.' },
    ],
  },
  {
    q: 'Truth: do you actually like it?',
    answers: [
      { label: 'Yes.', mood: 5, reply: 'I knew it.' },
      { label: 'It\'s complicated.', mood: 2, reply: 'It\'s really not.' },
    ],
  },
  {
    q: 'Truth: have you ever pretended to faint?',
    answers: [
      { label: 'Never. Every faint is real.', mood: 5, reply: 'Good. We would know.' },
      { label: 'Once.', mood: -1, reply: 'Unbelievable. You owe us one.' },
    ],
  },
  {
    q: 'Truth: what should I eat before the next round?',
    answers: [
      { label: 'Eggs.', mood: 3, reply: 'Evil. I like it.' },
      { label: 'Beans.', mood: 3, reply: 'Classic.' },
      { label: 'Something light, please.', mood: -1, reply: 'Absolutely not.' },
    ],
  },
];

export interface Dare {
  text: string;
  /** The flag it unlocks (a position), and the position a dare session would use. */
  unlock: string;
}

export const DARES: readonly Dare[] = [
  { text: 'Dare: lie on the floor while I sit. Full weight. Ten seconds.', unlock: 'pos:real_sit' },
  { text: 'Dare: kneel behind me while I\'m on all fours. Nose close.', unlock: 'pos:all_fours' },
  { text: 'Dare: head under my blanket. I\'ll do the rest.', unlock: 'pos:dutch_oven' },
  { text: 'Dare: head in the box. I sit on top.', unlock: 'pos:fart_box' },
  { text: 'Dare: sniff my hip and describe it like a wine.', unlock: 'pos:hip_sniff' },
];

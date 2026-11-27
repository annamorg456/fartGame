// Rare events (docs/GAME_PLAN.md §9.1): a power cut movie night, a lost bet, a fridge raid, a hide and seek challenge,
// two girls loaded at once, a talent show, sleepwalking. Each has when it can happen, an opening scene and what follows
// (a session, a request, or an effect on the world). The world director plays them. Pure data and rules.
import type { CastId, FartGirlId, PositionId, RequestId, SituationId, SessionMode } from '../contracts.ts';
import { between, type CardCtx, ready } from './context.ts';

export type RareThen =
  | { kind: 'session'; situation: SituationId; position: PositionId; girls: number; mode?: SessionMode }
  | { kind: 'request'; request: RequestId }
  | { kind: 'effect'; effect: 'fridge_raid' };

export interface Rare {
  id: string;
  label: string;
  weight: number;
  minChapter?: number;
  fits(c: CardCtx): boolean;
  /** The opening lines; 'lead' is the girl who leads (the gassiest ready one), 'sister' is Chiara. */
  intro: ReadonlyArray<{ who: 'lead' | 'second' | 'sister' | 'him'; text: string }>;
  then: RareThen;
}

const gassy = (c: CardCtx, gas: number, n = 1): boolean => ready(c, gas, 40).length >= n;

export const RARES: readonly Rare[] = [
  {
    id: 'power_cut', label: 'Power cut', weight: 0.5,
    fits: (c) => between(c, 19, 1) && gassy(c, 30),
    intro: [
      { who: 'lead', text: 'And the power\'s gone. Great. No TV, no phone, no lights.' },
      { who: 'lead', text: 'I guess we\'ll have to make our own entertainment. Couch. Lie down.' },
    ],
    then: { kind: 'session', situation: 'movie_night', position: 'couch_sit', girls: 1 },
  },
  {
    id: 'lost_bet', label: 'A lost bet', weight: 0.5,
    fits: (c) => between(c, 12, 23) && gassy(c, 36),
    intro: [
      { who: 'lead', text: 'Remember the bet? You lost. Floor. Face up. Full weight this time.' },
      { who: 'him', text: 'I don\'t remember making a bet.' },
      { who: 'lead', text: 'That\'s how you lost it.' },
    ],
    then: { kind: 'session', situation: 'dare', position: 'real_sit', girls: 1 },
  },
  {
    id: 'fridge_raid', label: 'Fridge raid', weight: 0.6,
    fits: (c) => between(c, 15, 1) && c.fartAwake.length >= 1,
    intro: [
      { who: 'lead', text: 'Fridge raid! Everything with beans, cheese or garlic. Go go go.' },
      { who: 'sister', text: 'You are all disgusting. Save me some crisps.' },
    ],
    then: { kind: 'effect', effect: 'fridge_raid' },
  },
  {
    id: 'hide_seek_challenge', label: 'Hide and seek challenge', weight: 0.5, minChapter: 2,
    fits: (c) => between(c, 11, 21) && gassy(c, 24),
    intro: [{ who: 'lead', text: 'Challenge: if I find you in under a minute, you get the all-fours treatment. Hide!' }],
    then: { kind: 'request', request: 'hide_seek' },
  },
  {
    id: 'double_trouble', label: 'Double trouble', weight: 0.5, minChapter: 2,
    fits: (c) => between(c, 17, 1) && gassy(c, 50, 2),
    intro: [
      { who: 'lead', text: 'We\'re both completely loaded. This is an emergency.' },
      { who: 'second', text: 'One couch. One of you. Two of us. Do the maths.' },
    ],
    then: { kind: 'session', situation: 'movie_night', position: 'couch_sit', girls: 2 },
  },
  {
    id: 'talent_show', label: 'Talent show', weight: 0.4, minChapter: 3,
    fits: (c) => between(c, 16, 23) && gassy(c, 30, 2),
    intro: [
      { who: 'sister', text: 'My friends are doing a "talent show". I\'m not watching. You\'re the audience. Bye.' },
      { who: 'lead', text: 'Rate every act. Honestly. We\'ll know.' },
    ],
    then: { kind: 'session', situation: 'contest', position: 'floor_facesit', girls: 2, mode: 'rate' },
  },
  {
    id: 'sleepwalk', label: 'Sleepwalking', weight: 0.4,
    fits: (c) => between(c, 1, 5) && c.view.girls.some((g) => g.home && g.id !== 'chiara' && g.gas >= 30),
    intro: [{ who: 'lead', text: 'Mmh... comfy pillow... (she is fast asleep and climbing onto your face)' }],
    then: { kind: 'session', situation: 'bedtime', position: 'bed_facesit', girls: 1 },
  },
];

export const rareById = (id: string): Rare | undefined => RARES.find((r) => r.id === id);

/** The cast of a rare's opening: who 'lead', 'second' and 'sister' are. */
export function rareCast(rare: Rare, lead: FartGirlId, second: FartGirlId | null): (who: Rare['intro'][number]['who']) => CastId {
  void rare;
  return (who) => (who === 'lead' ? lead : who === 'second' ? (second ?? lead) : who === 'sister' ? 'chiara' : 'him');
}

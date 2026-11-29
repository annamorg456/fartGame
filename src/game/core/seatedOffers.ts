// Her offers of the seated sessions in free roam (docs/work/W3-seated.md item 4; docs/GAME_PLAN.md §5 "Dinner" and
// "Movie night"): at dinner time, while she cooks, she offers dinner with him on all fours behind her chair at the table's
// end; in the evening, while she watches TV on the couch, she offers movie night with him as her cushion (the real sit).
// She asks when he comes to her (the dialog box, like the floor's "want more?"); a "not now" comes back later, a "yes"
// not again that day. Until the director runs on the lean runtime (E2: its cards sit_dinner and sit_movie make the same
// sessions), this is the lean runtime's way into them. Pure.
import type { PositionId, SituationId } from './contracts.ts';

export type SeatedOfferId = 'dinner' | 'movie_night';

export interface SeatedOffer {
  id: SeatedOfferId;
  situation: SituationId;
  position: PositionId;
  /** Her activity when she offers it (the lean runtime's: cook at the stove, tv on the couch). */
  activity: string;
  /** The hours of the day it can come (from, to; `to` past 24 runs into the night). */
  hours: readonly [number, number];
  /** The least gas and mood she needs. */
  gas: number;
  mood: number;
  /** Game minutes before a declined offer comes again. */
  again: number;
  lines: readonly string[];
  yes: string;
  no: string;
}

export const SEATED_OFFERS: Readonly<Record<SeatedOfferId, SeatedOffer>> = {
  dinner: {
    id: 'dinner', situation: 'dinner', position: 'behind_chair', activity: 'cook', hours: [18, 21.5], gas: 35, mood: 40, again: 120,
    lines: [
      'Dinner\'s ready. I\'m eating at the table... and you know where you go.',
      'I made beans. Again. Get behind my chair, judge.',
      'Eat with me? Well. Not eat, exactly. Behind my chair.',
    ],
    yes: 'Behind your chair.', no: 'Not now.',
  },
  movie_night: {
    id: 'movie_night', situation: 'movie_night', position: 'couch_sit', activity: 'tv', hours: [19, 25], gas: 35, mood: 40, again: 150,
    lines: [
      'Movie night. The couch is all mine... unless you want to be my cushion?',
      'Lie down on the couch. I pick the movie, you\'re the seat.',
      'This couch is so lumpy. You\'d make a better cushion.',
    ],
    yes: 'I\'ll be your cushion.', no: 'Not tonight.',
  },
};

export const SEATED_OFFER_IDS = Object.keys(SEATED_OFFERS) as SeatedOfferId[];

/** What the offers look at: the game clock, her activity and state, how close he is. */
export interface OfferContext {
  /** Game minutes since day 1, 00:00. */
  time: number;
  activity: string | null;
  /** She is at it (not walking there, not up for a fart). */
  doing: boolean;
  gas: number;
  mood: number;
  /** He came to her (within talking distance). */
  near: boolean;
}

/** When each offer was last made (game minutes) and the day each was last taken. */
export interface OfferState {
  asked: Partial<Record<SeatedOfferId, number>>;
  taken: Partial<Record<SeatedOfferId, number>>;
}

export const freshOffers = (): OfferState => ({ asked: {}, taken: {} });

const dayOf = (time: number): number => Math.floor(time / 1440);
const hourOf = (time: number): number => (((time % 1440) + 1440) % 1440) / 60;

/** Whether the hour of the day is in the window (a window past 24 wraps into the next morning). */
export function inHours(time: number, [from, to]: readonly [number, number]): boolean {
  const h = hourOf(time);
  return (h >= from && h < to) || (to > 24 && h < to - 24);
}

/** The offer due now, or null. */
export function dueOffer(c: OfferContext, s: OfferState): SeatedOfferId | null {
  if (!c.near || !c.doing) return null;
  for (const id of SEATED_OFFER_IDS) {
    const o = SEATED_OFFERS[id];
    if (c.activity !== o.activity || !inHours(c.time, o.hours) || c.gas < o.gas || c.mood < o.mood) continue;
    // Taken today (the night's movie runs past midnight: the evening it began counts).
    const taken = s.taken[id];
    if (taken !== undefined && taken === dayOf(c.time - (hourOf(c.time) < 6 ? 360 : 0))) continue;
    const asked = s.asked[id];
    if (asked !== undefined && c.time - asked < o.again) continue;
    return id;
  }
  return null;
}

/** The state after she asked (`taken`: he said yes). */
export function afterOffer(s: OfferState, id: SeatedOfferId, time: number, taken: boolean): OfferState {
  return {
    asked: { ...s.asked, [id]: time },
    taken: taken ? { ...s.taken, [id]: dayOf(time - (hourOf(time) < 6 ? 360 : 0)) } : s.taken,
  };
}

/** Her line for the `n`-th time she makes this offer (never the same twice running). */
export const offerLine = (id: SeatedOfferId, n: number): string => {
  const lines = SEATED_OFFERS[id].lines;
  return lines[((n % lines.length) + lines.length) % lines.length]!;
};

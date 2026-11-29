import { describe, expect, it } from 'vitest';
import { afterOffer, dueOffer, freshOffers, inHours, type OfferContext, offerLine, SEATED_OFFERS } from './seatedOffers.ts';

const at = (day: number, h: number, m = 0): number => (day - 1) * 1440 + h * 60 + m;
const ctx = (o: Partial<OfferContext>): OfferContext => ({ time: at(1, 19), activity: 'cook', doing: true, gas: 60, mood: 55, near: true, ...o });

describe('her seated offers in free roam (dinner, movie night)', () => {
  it('offers dinner while she cooks at dinner time, movie night while she watches TV in the evening', () => {
    expect(dueOffer(ctx({ time: at(1, 18, 30) }), freshOffers())).toBe('dinner');
    expect(dueOffer(ctx({ time: at(1, 17, 30) }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ time: at(1, 21, 45) }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ time: at(1, 21), activity: 'tv' }), freshOffers())).toBe('movie_night');
    // The movie night runs past midnight, not into the small hours.
    expect(dueOffer(ctx({ time: at(2, 0, 30), activity: 'tv' }), freshOffers())).toBe('movie_night');
    expect(dueOffer(ctx({ time: at(2, 2), activity: 'tv' }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ time: at(1, 15), activity: 'tv' }), freshOffers())).toBeNull();
    expect(SEATED_OFFERS.dinner.position).toBe('behind_chair');
    expect(SEATED_OFFERS.movie_night.position).toBe('couch_sit');
  });

  it('waits for him to come to her, for her to be at it, and for her gas and mood', () => {
    expect(dueOffer(ctx({ near: false }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ doing: false }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ gas: 20 }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ mood: 30 }), freshOffers())).toBeNull();
    expect(dueOffer(ctx({ activity: 'fridge' }), freshOffers())).toBeNull();
  });

  it('comes back a while after a "not now", and not again the day he said yes', () => {
    const asked = afterOffer(freshOffers(), 'dinner', at(1, 18, 30), false);
    expect(dueOffer(ctx({ time: at(1, 19) }), asked)).toBeNull();
    expect(dueOffer(ctx({ time: at(1, 20, 31) }), asked)).toBe('dinner');
    const taken = afterOffer(freshOffers(), 'dinner', at(1, 18, 30), true);
    expect(dueOffer(ctx({ time: at(1, 21) }), taken)).toBeNull();
    expect(dueOffer(ctx({ time: at(2, 18, 30) }), taken)).toBe('dinner');
    // A movie night taken at half past midnight counts for the evening before.
    const night = afterOffer(freshOffers(), 'movie_night', at(2, 0, 30), true);
    expect(dueOffer(ctx({ time: at(2, 0, 50) + 200, activity: 'tv' }), night)).toBeNull();
    expect(dueOffer(ctx({ time: at(2, 20), activity: 'tv' }), night)).toBe('movie_night');
  });

  it('varies her line, never the same twice running', () => {
    for (const id of ['dinner', 'movie_night'] as const) {
      for (let n = 0; n < 6; n++) expect(offerLine(id, n)).not.toBe(offerLine(id, n + 1));
    }
    expect(inHours(at(1, 23, 59), [19, 25])).toBe(true);
    expect(inHours(at(1, 1, 0), [19, 25])).toBe(false);
  });
});

// What was already offered today (E3A): the director's cards (dinner, movie night, hide and seek: core/director/cards.ts,
// the requests, the rare events, a story beat) and the lean free roam's own offers (engine/seatedOffers.ts, engine/
// offers.ts) never offer the same thing twice on the same game day, whoever asked first. In memory, a fresh world starts
// empty. Pure apart from its small state.
import { dayOf } from '../core/clock.ts';
import type { RequestId, SituationId } from '../core/contracts.ts';

export type OfferKind = 'dinner' | 'movie_night' | 'hide_seek';

const KINDS: readonly string[] = ['dinner', 'movie_night', 'hide_seek'];
let day = -1;
const today = new Set<OfferKind>();

/** The kind of offer a situation or a request is, or null (it has no double). */
export const offerKind = (id: SituationId | RequestId): OfferKind | null => (KINDS.includes(id) ? (id as OfferKind) : null);

function at(time: number): Set<OfferKind> {
  const d = dayOf(time);
  if (d !== day) {
    day = d;
    today.clear();
  }
  return today;
}

export function noteOffer(kind: OfferKind | null, time: number): void {
  if (kind) at(time).add(kind);
}

export const offeredToday = (kind: OfferKind | null, time: number): boolean => !!kind && at(time).has(kind);

/** A fresh world (a new game, Continue, free play). */
export function clearOffers(): void {
  day = -1;
  today.clear();
}

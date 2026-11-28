// The weighted deck (docs/GAME_PLAN.md §9.1; GAME_LANES LA 3): each game hour the director draws one card from those
// that fit (chapter, unlock flag, the card's own conditions), off cooldown and under their daily cap (two at most:
// no event more than twice a day), with the last card weighed down so the same thing doesn't come straight back. A
// "quiet" weight leaves some hours to the player. Pure: the state is a plain object returned anew.
import { dayOf } from '../clock.ts';
import type { GameEvent } from '../contracts.ts';
import type { Rand } from '../random.ts';
import { type Card, CARDS, unlocked } from './cards.ts';
import type { CardCtx } from './context.ts';
import type { LineMemory } from './lines.ts';

export interface DeckState {
  /** Game time each card was last drawn. */
  lastAt: Record<string, number>;
  /** The day `today` counts. */
  day: number;
  today: Record<string, number>;
  last: string | null;
  memory: LineMemory;
}

export const newDeck = (): DeckState => ({ lastAt: {}, day: 0, today: {}, last: null, memory: {} });

/** The daily cap when a card sets none. */
export const PER_DAY = 2;
/** The weight of "nothing this hour" against the sum of the fitting cards' weights. */
export const QUIET_SHARE = 0.3;

const todayCounts = (s: DeckState, day: number): Record<string, number> => (s.day === day ? s.today : {});

/** A card's weight now (0: it can't be drawn). */
export function cardWeight(card: Card, c: CardCtx, s: DeckState): number {
  if ((card.minChapter ?? 1) > c.chapter || !unlocked(c, card.flag)) return 0;
  const last = s.lastAt[card.id];
  if (last !== undefined && c.view.time - last < card.cooldown) return 0;
  if ((todayCounts(s, c.view.day)[card.id] ?? 0) >= (card.perDay ?? PER_DAY)) return 0;
  const fit = card.fit(c);
  if (fit <= 0) return 0;
  return card.weight * fit * (s.last === card.id ? 0.3 : 1);
}

/** Every card that could be drawn now, with its weight. */
export function possible(c: CardCtx, s: DeckState, cards: readonly Card[] = CARDS): Array<{ card: Card; weight: number }> {
  return cards.map((card) => ({ card, weight: cardWeight(card, c, s) })).filter((x) => x.weight > 0);
}

/** Marks a card as drawn at the view's time. */
export function noteDrawn(s: DeckState, card: string, time: number, day = dayOf(time)): DeckState {
  const today = { ...todayCounts(s, day) };
  today[card] = (today[card] ?? 0) + 1;
  return { ...s, lastAt: { ...s.lastAt, [card]: time }, day, today, last: card };
}

/**
 * One hour's draw: a weighted card (its variant made from the world), or nothing (the quiet share, or nothing fits).
 * A card whose variant can't be made after all is skipped for the next best draw.
 */
export function draw(c: CardCtx, s: DeckState, r: Rand, quiet = QUIET_SHARE, cards: readonly Card[] = CARDS): { event: GameEvent | null; state: DeckState } {
  let rows = possible(c, s, cards);
  const total = rows.reduce((a, x) => a + x.weight, 0);
  if (!rows.length || r() < quiet * (total > 0 ? 1 : 0)) return { event: null, state: { ...s, memory: c.memory } };
  while (rows.length) {
    const sum = rows.reduce((a, x) => a + x.weight, 0);
    let x = r() * sum;
    const pick = rows.find((row) => (x -= row.weight) <= 0) ?? rows.at(-1)!;
    const event = pick.card.make(c, r);
    if (event) return { event, state: { ...noteDrawn(s, pick.card.id, c.view.time, c.view.day), memory: c.memory } };
    rows = rows.filter((row) => row !== pick);
  }
  return { event: null, state: { ...s, memory: c.memory } };
}

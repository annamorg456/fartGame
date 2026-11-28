// The event director's hour (docs/GAME_PLAN.md §9.1; GAME_LANES LA 3): first what is due (a story beat waiting for
// its moment, friends arriving or leaving on the day's planned visits or the sister's invites), then one draw from
// the deck. Returns the events in order and the new state. world/director.ts calls it each game hour against the
// SceneHost; core/sim plays it headless. Pure.
import { dayOf, minuteOfDay } from '../clock.ts';
import { FART_GIRL_IDS, type GameEvent, type GirlId, type WorldView } from '../contracts.ts';
import { visitsOn } from '../day.ts';
import { rand, type Rand, seedOf } from '../random.ts';
import { cardCtx, type CardCtx } from './context.ts';
import { draw, type DeckState, newDeck, noteDrawn, QUIET_SHARE } from './deck.ts';

export interface DirectorState {
  deck: DeckState;
  /** Friends in the house the director brought, and the game time each leaves. */
  guests: Partial<Record<GirlId, number>>;
}

export const newDirector = (): DirectorState => ({ deck: newDeck(), guests: {} });

export interface HourOptions {
  seed: number;
  /** His name for the lines. */
  him?: string;
  /** A story beat that is due now (the story machine's), played before anything else. */
  storyBeat?: string | null;
  /** The quiet share (tests and the sim can change it). */
  quiet?: number;
  r?: Rand;
}

/** The friends the story has let in (chapter 2 on, or their own flag). */
export function friendsAllowed(view: WorldView): GirlId[] {
  const ch = view.chapter === 'free' ? 6 : view.chapter;
  return (['kiki', 'elena', 'maya'] as GirlId[]).filter((g) => ch >= 2 || view.flags.includes(`girl:${g}`));
}

/** A sister's invite brings a friend for about three hours. */
export const INVITE_STAY = 180;

function dueVisits(c: CardCtx, s: DirectorState): { events: GameEvent[]; guests: DirectorState['guests'] } {
  const { view } = c;
  const day = dayOf(view.time);
  const dayStart = (day - 1) * 1440;
  const events: GameEvent[] = [];
  const guests = { ...s.guests };
  const homeNow = new Set(view.girls.filter((g) => g.home).map((g) => g.id));
  // Leaving: a guest's time is up (late at night the visit ends anyway).
  for (const [id, leaveAt] of Object.entries(guests) as [GirlId, number][]) {
    if (view.time >= leaveAt) {
      delete guests[id];
      if (homeNow.has(id)) events.push({ card: `visit_leave_${id}`, kind: 'visit', girl: id, arrive: false });
    }
  }
  // Arriving: today's planned visits whose arrival falls in this hour.
  for (const v of visitsOn(day, c.seed, friendsAllowed(view))) {
    const at = dayStart + v.from;
    if (view.time >= at && view.time < at + 60 && !homeNow.has(v.girl) && guests[v.girl] === undefined) {
      guests[v.girl] = dayStart + v.to;
      events.push({ card: `visit_arrive_${v.girl}`, kind: 'visit', girl: v.girl, arrive: true });
    }
  }
  return { events, guests };
}

/** The sister in a good mood invites a friend who isn't here (chapter 2 on, afternoons and evenings). */
function invite(c: CardCtx, s: DirectorState, r: Rand): GirlId | null {
  const sister = c.view.girls.find((g) => g.id === 'chiara');
  if (!sister || !c.awake.includes(sister) || sister.mood < 65 || c.hour < 15 || c.hour >= 21) return null;
  const invited = s.deck.day === c.view.day ? (s.deck.today['visit_invite'] ?? 0) : 0;
  if (invited >= 1) return null;
  const away = friendsAllowed(c.view).filter((id) => !c.view.girls.find((g) => g.id === id)?.home && s.guests[id] === undefined);
  if (!away.length || r() > 0.25) return null;
  return away[Math.floor(r() * away.length)]!;
}

/** One game hour: what is due, then one draw. */
export function directorHour(view: WorldView, s: DirectorState, o: HourOptions): { events: GameEvent[]; state: DirectorState } {
  const r = o.r ?? rand(seedOf('director', view.time, o.seed));
  const c = cardCtx(view, o.seed, s.deck.memory, o.him);
  const due = dueVisits(c, s);
  let state: DirectorState = { ...s, guests: due.guests };
  const events = [...due.events];
  if (o.storyBeat) {
    events.push({ card: `story_${o.storyBeat}`, kind: 'story', beat: o.storyBeat });
    state = { ...state, deck: noteDrawn(state.deck, `story_${o.storyBeat}`, view.time) };
    return { events, state };
  }
  const friend = invite(c, state, r);
  if (friend) {
    events.push({ card: 'visit_invite', kind: 'visit', girl: friend, arrive: true });
    state = { deck: noteDrawn(state.deck, 'visit_invite', view.time), guests: { ...state.guests, [friend]: view.time + INVITE_STAY } };
    return { events, state };
  }
  // The deck sees the friends who are arriving this hour as home already (they can join what is drawn next hour).
  const d = draw(c, state.deck, r, o.quiet ?? QUIET_SHARE);
  if (d.event) events.push(d.event);
  return { events, state: { ...state, deck: d.state } };
}

/** The game hour a time falls in (the world director runs once per hour). */
export const hourIndex = (time: number): number => Math.floor(time / 60);

/** Minute of the day helper re-exported for the world side. */
export { minuteOfDay };

/** The fart girls a session can call in now: awake at home, with some gas (for "can my friend try?"). */
export function available(view: WorldView, exclude: readonly string[] = []): typeof FART_GIRL_IDS[number][] {
  return FART_GIRL_IDS.filter((id) => {
    const g = view.girls.find((x) => x.id === id);
    return !!g && g.home && g.activity !== 'sleep' && g.activity !== 'away' && g.gas >= 15 && !exclude.includes(id);
  });
}

// The event deck's cards (docs/GAME_PLAN.md §5, §8, §9.1; GAME_LANES LA 3): each card says when it fits (chapter,
// unlock flag, who is home and what they do, gas, mood, the hour), how much it weighs then, its cooldown, and how it
// becomes a GameEvent (its variants: who, where, which position). The sister is never in a fart card. Pure.
import type { FartGirlId, GameEvent, GirlView, PositionId, RequestId, SituationId, SniffStaging } from '../contracts.ts';
import type { Rand } from '../random.ts';
import { ACTIVITY_STAGING } from '../../data/schedules.ts';
import { between, type CardCtx, gassiest, ready } from './context.ts';
import { pickLine } from './lines.ts';
import { RARES } from './rares.ts';

export interface Card {
  id: string;
  kind: GameEvent['kind'];
  /** Base weight when it fits. */
  weight: number;
  /** Game minutes before it can come again. */
  cooldown: number;
  /** At most this many times a day (default 2). */
  perDay?: number;
  minChapter?: number;
  /** An unlock flag it needs (free play has every unlock). */
  flag?: string;
  /** 0 when it cannot fire now, else a weight multiplier. */
  fit(c: CardCtx): number;
  make(c: CardCtx, r: Rand): GameEvent | null;
}

export const unlocked = (c: CardCtx, flag: string | undefined): boolean => !flag || c.chapter >= 6 || c.flags.has(flag);

const pickOne = <T>(list: readonly T[], r: Rand): T | null => (list.length ? list[Math.floor(r() * list.length)]! : null);
const gasW = (g: GirlView | null): number => (g ? 0.4 + g.gas / 60 : 0);
const night = (c: CardCtx): boolean => between(c, 22, 6);

// ---- Roam farts: one card per Sniff staging, so a day's farts spread over places ----

function fartCard(staging: SniffStaging, weight: number): Card {
  const at = (c: CardCtx): (GirlView & { id: FartGirlId })[] =>
    c.fartAwake.filter((g) => g.gas >= 14 && g.activity && ACTIVITY_STAGING[g.activity] === staging);
  return {
    id: `fart_${staging}`, kind: 'roam_fart', weight, cooldown: 90,
    fit: (c) => gasW(gassiest(at(c))),
    make: (c, r) => {
      const g = pickOne(at(c), r);
      return g ? { card: `fart_${staging}`, kind: 'roam_fart', girl: g.id } : null;
    },
  };
}

const STAGINGS: ReadonlyArray<readonly [SniffStaging, number]> = [
  ['stove', 3], ['fridge', 2.5], ['couch', 3], ['desk', 2.5], ['bed', 2], ['window', 2], ['table', 2], ['sink', 2], ['mirror', 2], ['laundry', 2],
];

/** Night: a girl with gas gets up for the fridge and lets one go on the way (residents and sleepover guests). */
const midnightSnack: Card = {
  id: 'midnight_snack', kind: 'roam_fart', weight: 2, cooldown: 300, perDay: 1,
  fit: (c) => (between(c, 0, 6) && c.view.girls.some((g) => g.home && g.id !== 'chiara' && g.gas >= 14) ? 1 : 0),
  make: (c, r) => {
    const list = c.view.girls.filter((g): g is GirlView & { id: FartGirlId } => g.home && g.id !== 'chiara' && g.gas >= 14);
    const g = pickOne(list, r);
    return g ? { card: 'midnight_snack', kind: 'roam_fart', girl: g.id } : null;
  },
};

/** Asleep, she lets one go under the covers (the bed staging). */
const asleep = (c: CardCtx): (GirlView & { id: FartGirlId })[] =>
  c.view.girls.filter((g): g is GirlView & { id: FartGirlId } => g.home && g.activity === 'sleep' && g.id !== 'chiara' && g.gas >= 10);
const fartAsleep: Card = {
  id: 'fart_asleep', kind: 'roam_fart', weight: 1.5, cooldown: 150,
  fit: (c) => (asleep(c).length ? 1 : 0),
  make: (c, r) => {
    const g = pickOne(asleep(c), r);
    return g ? { card: 'fart_asleep', kind: 'roam_fart', girl: g.id } : null;
  },
};

// ---- Situations (§5): sessions that start from what is going on ----

interface SitSpec {
  id: string;
  situation: SituationId;
  position: PositionId | ((c: CardCtx, r: Rand) => PositionId);
  weight: number;
  cooldown: number;
  minChapter?: number;
  flag?: string;
  girls?: number;
  guys?: GuyIdList;
  perDay?: number;
  ask?: boolean;
  gas?: number;
  mood?: number;
  /** Extra condition (time, activity). */
  when?: (c: CardCtx) => boolean;
  /** Prefer girls doing one of these. */
  doing?: readonly string[];
}
type GuyIdList = readonly ('luca' | 'marco')[];

function sitCard(s: SitSpec): Card {
  const n = s.girls ?? 1;
  const pool = (c: CardCtx): (GirlView & { id: FartGirlId })[] => {
    // Gas: about what finishes him at Average on her own tank (LC's balance, core/sim/session.ts).
    const list = ready(c, s.gas ?? 50, s.mood ?? 50);
    if (!s.doing) return list;
    const doing = list.filter((g) => g.activity && s.doing!.includes(g.activity));
    return doing.length ? [...doing, ...list.filter((g) => !doing.includes(g))] : [];
  };
  return {
    id: s.id, kind: 'situation', weight: s.weight, cooldown: s.cooldown, perDay: s.perDay, minChapter: s.minChapter, flag: s.flag ?? `sit:${s.situation}`,
    fit: (c) => {
      if (s.when && !s.when(c)) return 0;
      const p = pool(c);
      return p.length >= n ? gasW(p[0]!) : 0;
    },
    make: (c, r) => {
      const p = pool(c);
      if (p.length < n) return null;
      // The first girl leads (the one doing the activity, or the gassiest); the rest are picked at random.
      const lead = s.doing ? p[0]! : gassiest(p)!;
      const rest = p.filter((g) => g !== lead);
      const girls: FartGirlId[] = [lead.id];
      while (girls.length < n && rest.length) girls.push(rest.splice(Math.floor(r() * rest.length), 1)[0]!.id);
      const position = typeof s.position === 'function' ? s.position(c, r) : s.position;
      return {
        card: s.id, kind: 'situation', ask: s.ask ?? true,
        request: { situation: s.situation, position, girls, ...(s.guys ? { guys: [...s.guys] } : {}) },
      };
    },
  };
}

const anyUnlockedPosition = (c: CardCtx, r: Rand): PositionId => {
  const all: PositionId[] = ['floor_facesit', 'real_sit', 'all_fours', 'hip_sniff', 'couch_sit', 'fart_box', 'seat_box'];
  const open = all.filter((p) => unlocked(c, `pos:${p}`));
  return pickOne(open.length ? open : ['floor_facesit'], r)!;
};

const SITUATIONS: Card[] = [
  sitCard({ id: 'sit_passing', situation: 'passing_fart', position: 'hip_sniff', weight: 2, cooldown: 240, gas: 65, mood: 45, flag: 'pos:hip_sniff', when: (c) => !night(c) }),
  sitCard({ id: 'sit_floor_rest', situation: 'floor_rest', position: 'floor_facesit', weight: 2.2, cooldown: 300, gas: 50, mood: 55, when: (c) => between(c, 10, 22) }),
  sitCard({ id: 'sit_dinner', situation: 'dinner', position: 'behind_chair', weight: 3, cooldown: 600, perDay: 1, doing: ['eat', 'cook'], when: (c) => between(c, 18, 21.5) }),
  sitCard({ id: 'sit_movie', situation: 'movie_night', position: 'couch_sit', weight: 3, cooldown: 480, doing: ['tv'], when: (c) => between(c, 19, 1) }),
  sitCard({ id: 'sit_seat_war', situation: 'movie_night', position: 'couch_sit', weight: 2, cooldown: 600, girls: 2, minChapter: 2, flag: 'sit:seat_war', doing: ['tv', 'phone'], when: (c) => between(c, 19, 1) }),
  sitCard({ id: 'sit_gaming', situation: 'gaming', position: 'seat_box', weight: 2.5, cooldown: 360, gas: 45, doing: ['game_desk'] }),
  sitCard({ id: 'sit_bedtime', situation: 'bedtime', position: (c, r) => (unlocked(c, 'pos:dutch_oven') && r() < 0.45 ? 'dutch_oven' : 'bed_facesit'), weight: 3, cooldown: 600, perDay: 1, gas: 50, mood: 45, when: (c) => between(c, 22, 2) }),
  sitCard({ id: 'sit_trio', situation: 'bedtime', position: 'bed_facesit', weight: 2.5, cooldown: 900, perDay: 1, girls: 3, minChapter: 2, flag: 'sit:trio', gas: 26, when: (c) => between(c, 22, 2) }),
  sitCard({ id: 'sit_hide_seek', situation: 'hide_seek', position: 'all_fours', weight: 1.6, cooldown: 600, perDay: 1, flag: 'pos:all_fours', gas: 60, when: (c) => between(c, 11, 21) }),
  sitCard({ id: 'sit_board_game', situation: 'board_game', position: 'floor_facesit', weight: 2, cooldown: 900, perDay: 1, girls: 2, guys: ['luca'], minChapter: 3, when: (c) => between(c, 15, 23) }),
  sitCard({ id: 'sit_dare', situation: 'dare', position: anyUnlockedPosition, weight: 1.8, cooldown: 600, perDay: 1, girls: 2, minChapter: 2, ask: false, when: (c) => between(c, 19, 2) }),
  sitCard({ id: 'sit_fart_box', situation: 'floor_rest', position: 'fart_box', weight: 1.6, cooldown: 600, perDay: 1, minChapter: 3, flag: 'pos:fart_box', gas: 45 }),
  sitCard({ id: 'sit_real_sit', situation: 'floor_rest', position: 'real_sit', weight: 1.6, cooldown: 600, perDay: 1, flag: 'pos:real_sit', gas: 45, mood: 60, when: (c) => between(c, 10, 23) }),
  sitCard({ id: 'sit_gas_mask', situation: 'finale', position: 'gas_mask', weight: 1, cooldown: 1440, perDay: 1, minChapter: 5, flag: 'pos:gas_mask', gas: 45, mood: 60, when: (c) => between(c, 18, 24) }),
];

// ---- Requests (§8) ----

function requestCard(request: RequestId, weight: number, o: { minChapter?: number; girls?: number; gas?: number; from?: number; to?: number } = {}): Card {
  const pool = (c: CardCtx) => ready(c, o.gas ?? 20, 45);
  return {
    id: `req_${request}`, kind: 'request', weight, cooldown: 720, perDay: 1, minChapter: o.minChapter, flag: `req:${request}`,
    fit: (c) => (between(c, o.from ?? 10, o.to ?? 22) && pool(c).length >= (o.girls ?? 1) ? 1 : 0),
    make: (c, r) => {
      const g = pickOne(pool(c), r);
      return g ? { card: `req_${request}`, kind: 'request', request, girl: g.id } : null;
    },
  };
}

const REQUESTS: Card[] = [
  requestCard('guess_food', 1.6),
  requestCard('sniff_challenge', 1.4, { girls: 2, minChapter: 2 }),
  requestCard('contest_training', 1.8, { girls: 2, minChapter: 4 }),
  requestCard('smell_clinic', 1.2, { minChapter: 4, girls: 2 }),
  requestCard('box_roulette', 1.2, { minChapter: 3 }),
  requestCard('laundry_roulette', 1.2, { minChapter: 2, gas: 0 }),
  requestCard('hide_seek', 1.2, { minChapter: 2, from: 11, to: 21 }),
  requestCard('truth_dare', 1.4, { minChapter: 2, girls: 2, from: 19, to: 2 }),
];

// ---- Talk: little scenes that keep the house alive and hint at what to do ----

function talkCard(id: string, weight: number, key: string, pick: (c: CardCtx) => GirlView[], cooldown = 240, perDay = 1): Card {
  return {
    id, kind: 'talk', weight, cooldown, perDay,
    fit: (c) => (pick(c).length ? 1 : 0),
    make: (c, r) => {
      const g = pickOne(pick(c), r);
      if (!g) return null;
      const text = pickLine(key, g.id, r, c.memory, { him: c.him });
      return text ? { card: id, kind: 'talk', scene: { room: g.room ?? 'living', cast: [g.id, 'him'], lines: [{ who: g.id, text }] } } : null;
    },
  };
}

/** Everyone else asleep (late at night, early morning): he talks to himself (a hint or a thought). */
const NIGHT_THOUGHTS = [
  "Can't sleep. The whole house smells faintly of {food}. Somehow that helps.",
  'Note to self: buy more beans. For science.',
  "Is that the fridge humming or my stomach? Not mine. I don't fart. That's their job.",
  'If I sleep now, the morning comes faster. And the morning has breakfast. And breakfast has consequences.',
  'Somewhere in this house, someone is digesting cheese. I can feel it.',
];
const talkNight: Card = {
  id: 'talk_night', kind: 'talk', weight: 0.4, cooldown: 240,
  fit: (c) => (!c.awake.length ? 1 : 0),
  make: (c, r) => {
    const text = pickOne(NIGHT_THOUGHTS, r)!.replace('{food}', pickOne(['curry', 'garlic', 'cheese', 'beans'], r)!);
    return { card: 'talk_night', kind: 'talk', scene: { room: c.view.him.room ?? 'bedroom', cast: ['him'], lines: [{ who: 'him', text }] } };
  },
};

const TALKS: Card[] = [
  talkNight,
  talkCard('talk_sister', 0.9, 'talk', (c) => c.awake.filter((g) => g.id === 'chiara'), 300, 2),
  talkCard('talk_gassy', 1, 'talk_gassy', (c) => c.fartAwake.filter((g) => g.gas >= 45)),
  talkCard('talk_hungry', 0.9, 'talk_hungry', (c) => c.fartAwake.filter((g) => g.gas < 25)),
  talkCard('talk_happy', 0.6, 'talk_happy', (c) => c.fartAwake.filter((g) => g.mood >= 70)),
  talkCard('talk_greet', 0.6, 'greet', (c) => c.awake.filter((g) => g.id !== 'sophie'), 360),
];

// ---- Rare events ----

const RARE_CARDS: Card[] = RARES.map((rare) => ({
  id: `rare_${rare.id}`, kind: 'rare' as const, weight: rare.weight, cooldown: 2880, perDay: 1, minChapter: rare.minChapter,
  fit: (c: CardCtx) => (rare.fits(c) ? 1 : 0),
  make: () => ({ card: `rare_${rare.id}`, kind: 'rare' as const, rare: rare.id }),
}));

export const CARDS: readonly Card[] = [
  ...STAGINGS.map(([s, w]) => fartCard(s, w)), midnightSnack, fartAsleep, ...SITUATIONS, ...REQUESTS, ...TALKS, ...RARE_CARDS,
];

export const cardById = (id: string): Card | undefined => CARDS.find((c) => c.id === id);

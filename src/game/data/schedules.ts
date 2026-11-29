// The girls' days as data (docs/GAME_PLAN.md §4.1, §9.1; GAME_LANES LA 1): what each activity takes and where, the
// base weights of each period on weekdays and weekends, each girl's own leanings, when she is out, when she sleeps,
// and when the friends drop by. core/day.ts turns it into a day's plan; LB animates the activities. Pure data.
import type { ActivityId, GirlId, RoomId, SniffStaging, TimeOfDay } from '../core/contracts.ts';

/** How long an activity lasts (game minutes, a range). */
export const ACTIVITY_MINUTES: Readonly<Record<ActivityId, readonly [number, number]>> = {
  cook: [25, 45], tv: [30, 70], phone: [15, 35], fridge: [5, 10], eat: [15, 30], wash_up: [10, 20], game_desk: [30, 70],
  read: [25, 50], stretch: [15, 30], laundry: [15, 30], call: [10, 25], mirror: [8, 18], window: [6, 15],
  bed_phone: [20, 45], sleep: [0, 0], away: [90, 240],
};

/** The room each activity happens in (null: out of the house). */
export const ACTIVITY_ROOM: Readonly<Record<ActivityId, RoomId | null>> = {
  cook: 'kitchen', fridge: 'kitchen', eat: 'kitchen', wash_up: 'kitchen', tv: 'living', phone: 'living', read: 'living',
  stretch: 'living', call: 'living', window: 'living', game_desk: 'gameroom', laundry: 'bathroom', mirror: 'bathroom',
  bed_phone: 'bedroom', sleep: 'bedroom', away: null,
};

/** The activities a day is made of (sleep and away are placed by their own rules). */
export const DAY_ACTIVITIES: readonly ActivityId[] = [
  'cook', 'tv', 'phone', 'fridge', 'eat', 'wash_up', 'game_desk', 'read', 'stretch', 'laundry', 'call', 'mirror', 'window', 'bed_phone',
];

type Weights = Partial<Record<ActivityId, number>>;

/** Base weights per period (weekday, weekend). Meals lift cook and eat further (core/day.ts). */
export const PERIOD_WEIGHTS: Readonly<Record<'weekday' | 'weekend', Readonly<Record<TimeOfDay, Weights>>>> = {
  weekday: {
    morning: { cook: 3, fridge: 2, eat: 2, phone: 2, mirror: 2.5, stretch: 1.5, window: 1, wash_up: 1, call: 0.5 },
    day: { tv: 1.5, phone: 2, read: 2, game_desk: 1.5, laundry: 1.5, call: 1.5, eat: 1, cook: 1, fridge: 1, window: 1, stretch: 1 },
    evening: { cook: 2.5, eat: 2, wash_up: 1.5, tv: 3, phone: 2, game_desk: 2, call: 1, read: 1, fridge: 1, mirror: 0.5 },
    night: { tv: 1.5, bed_phone: 3, phone: 1.5, read: 1, mirror: 1, game_desk: 1 },
  },
  weekend: {
    morning: { cook: 2, fridge: 2, eat: 2, phone: 2.5, bed_phone: 2, stretch: 2, mirror: 1.5, window: 1 },
    day: { tv: 2.5, phone: 2, read: 1.5, game_desk: 2.5, laundry: 1, call: 2, eat: 1.5, cook: 1.5, fridge: 1, stretch: 1.5, window: 1 },
    evening: { cook: 2.5, eat: 2, tv: 3.5, game_desk: 2.5, phone: 1.5, call: 1, wash_up: 1, mirror: 1, fridge: 1 },
    night: { tv: 2.5, bed_phone: 2.5, game_desk: 1.5, phone: 1.5, mirror: 0.5 },
  },
};

export interface GirlDay {
  /** Multipliers on the base weights (her habits). */
  likes: Weights;
  /** Lives in the house (Sophie, Chiara) or drops by (the friends). */
  lives: boolean;
  /** Chance she is out for a while, per weekday period (residents only). */
  out: Partial<Record<TimeOfDay, number>>;
  /** Wake-up and bedtime (minute of day ranges). */
  wake: readonly [number, number];
  bed: readonly [number, number];
  /** Friends: the chance she drops by on a weekday evening and on a weekend afternoon. */
  visit?: { weekday: number; weekend: number };
  /** W1: the room she sleeps in (and lies on her bed with the phone in); absent = the main bedroom. */
  bedroom?: RoomId;
}

export const GIRL_DAYS: Readonly<Record<GirlId, GirlDay>> = {
  sophie: {
    likes: { cook: 1.8, tv: 1.4, phone: 1.3, fridge: 1.2, eat: 1.2, stretch: 1.1 }, lives: true, out: { day: 0.3 },
    wake: [390, 480], bed: [1380, 1435],
  },
  chiara: {
    likes: { phone: 1.8, call: 2, mirror: 1.6, laundry: 1.4, bed_phone: 1.4, cook: 0.6 }, lives: true, out: { morning: 0.35, day: 0.45, evening: 0.15 },
    wake: [420, 540], bed: [1395, 1439], bedroom: 'chiara_room',
  },
  kiki: {
    likes: { game_desk: 2, tv: 1.5, call: 1.4, fridge: 1.5, window: 0.6, read: 0.4 }, lives: false, out: {},
    wake: [480, 600], bed: [1410, 1439], visit: { weekday: 0.38, weekend: 0.6 },
  },
  elena: {
    likes: { stretch: 2.4, game_desk: 1.6, cook: 1.2, read: 0.7, bed_phone: 0.6 }, lives: false, out: {},
    wake: [360, 420], bed: [1350, 1410], visit: { weekday: 0.35, weekend: 0.55 },
  },
  maya: {
    likes: { read: 2.2, window: 1.8, bed_phone: 1.4, phone: 1.2, game_desk: 0.6, call: 0.5 }, lives: false, out: {},
    wake: [420, 500], bed: [1380, 1430], visit: { weekday: 0.32, weekend: 0.52 },
  },
};

/** When friends drop by (minute of day): weekday evenings, weekend afternoons into the evening. */
export const VISIT_WINDOWS: Readonly<Record<'weekday' | 'weekend', { arrive: readonly [number, number]; stay: readonly [number, number] }>> = {
  weekday: { arrive: [1050, 1170], stay: [120, 240] },
  weekend: { arrive: [720, 960], stay: [180, 420] },
};

/** Meal times (minute of day): cook and eat weigh more. */
export const MEALS: ReadonlyArray<readonly [number, number]> = [[420, 570], [720, 840], [1080, 1230]];

/** The Sniff staging an activity's fart uses (the director's card per staging; LB stages them). */
export const ACTIVITY_STAGING: Readonly<Partial<Record<ActivityId, SniffStaging>>> = {
  cook: 'stove', fridge: 'fridge', tv: 'couch', phone: 'couch', read: 'couch', call: 'couch', stretch: 'window', window: 'window',
  game_desk: 'desk', bed_phone: 'bed', eat: 'table', wash_up: 'sink', mirror: 'mirror', laundry: 'laundry',
};

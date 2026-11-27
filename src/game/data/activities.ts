// Where and how a girl does each activity (docs/GAME_PLAN.md §4.1, the contract's ActivityId): the spots she can use
// (several per activity, so two girls never share one: the couch's three seats, the dining chairs), her clip there (a
// seat on a piece, a lying pose on the bed, an upper-body loop for the phone, the pan, a book), what she looks at, and
// the Sniff cut scene's staging when she farts there. House coordinates (data/house.ts; yaw in degrees, 0 faces +Z).
// In free roam the coffee table stands 0.45 m nearer the TV than in the films' layout (a walking strip in front of the
// couch). Seats at the dining table and the desks have their free spot beside the chair (in front is the table).
import type { Vec3 } from '../../document/types.ts';
import type { ActivityId, RoomId, SniffStaging } from '../core/contracts.ts';
import type { Spot } from './house.ts';

export type { SniffStaging };

export interface ActivitySpot {
  /** Unique key (claims: two girls never use one spot). */
  key: string;
  room: RoomId;
  /** Where she stands (or stands up from, beside or in front of her seat). */
  stand: Spot;
  /** Her clip there (standing), or the seated / lying clip with `seat`. */
  clip: string;
  /** An upper-body loop over it (the phone, the pan, a book); a missing clip falls back to `upperFallback`. */
  upper?: string;
  upperFallback?: string;
  handProp?: 'phone' | 'none';
  seat?: { piece: string; anchor: string };
  lookAt?: Vec3;
  sniff: SniffStaging;
}

export interface Activity {
  label: string;
  spots: readonly ActivitySpot[];
}

/** The pipeline clips the game made (S1: cooking, eating; LB: reading, folding, washing up, brushing hair). */
export const COOK_CLIP = 'clip.cook_stir';
export const EAT_CLIP = 'clip.eat_hand_to_mouth';
export const READ_CLIP = 'clip.read_book';
export const FOLD_CLIP = 'clip.fold_laundry';
export const WASH_CLIP = 'clip.wash_dishes';
export const BRUSH_CLIP = 'clip.brush_hair';

/** The couch seats' front (the coffee table moved toward the TV leaves a strip at z ≈ 2.45). */
const COUCH_FRONT_Z = 2.45;
const TV_LOOK: Vec3 = [-5.3, 0.95, 5.0];
const COUCH_X = { seat_left: -4.71, seat_middle: -5.3, seat_right: -5.89 } as const;

const couchSeat = (anchor: keyof typeof COUCH_X, clip: string, sniff: SniffStaging, o: Partial<ActivitySpot> = {}): ActivitySpot => ({
  key: `couch:${anchor}`, room: 'living', stand: { at: [COUCH_X[anchor], 0, COUCH_FRONT_Z], yaw: 0 }, clip,
  seat: { piece: 'Couch', anchor }, sniff, ...o,
});

/** A dining chair: [piece name, chair x, chair z, chair yaw, free spot beside it]. */
const DINING: ReadonlyArray<readonly [string, number, number, number, Vec3]> = [
  ['Dining chair (west 1)', -2.42, -3.95, 90, [-2.9, 0, -4.45]],
  ['Dining chair (west 2)', -2.42, -3.05, 90, [-2.9, 0, -2.55]],
  ['Dining chair (east 1)', -0.88, -3.95, -90, [-0.55, 0, -4.5]],
  ['Dining chair (south end)', -1.65, -2.28, 180, [-1.05, 0, -1.9]],
];

const diningSeat = ([piece, , , yaw, free]: (typeof DINING)[number], upper: string): ActivitySpot => ({
  key: `table:${piece}`, room: 'kitchen', stand: { at: free, yaw }, clip: 'clip.sit_couch', upper, upperFallback: 'clip.thinking',
  seat: { piece, anchor: 'seat' }, lookAt: [-1.65, 0.78, -3.5], sniff: 'table',
});

/** Lying on the bed: 'left' is its north half (z 2.57, got into from z 2.0), 'right' its south half (z 3.33, from z 3.9). */
const bedLie = (side: 'left' | 'right', clip: string, o: Partial<ActivitySpot> = {}): ActivitySpot => ({
  key: `bed:${side}`, room: 'bedroom', stand: { at: [-0.25, 0, side === 'left' ? 1.75 : 4.15], yaw: side === 'left' ? 0 : 180 },
  clip, seat: { piece: 'Bed', anchor: `lie_${side}` }, sniff: 'bed', ...o,
});

export const ACTIVITIES: Readonly<Record<ActivityId, Activity>> = {
  cook: {
    label: 'cooking',
    spots: [{
      key: 'stove', room: 'kitchen', stand: { at: [-6.74, 0, -4.3], yaw: 180 }, clip: 'clip.stand_relaxed', upper: COOK_CLIP,
      lookAt: [-6.62, 0.92, -4.86], sniff: 'stove',
    }],
  },
  fridge: {
    label: 'at the fridge',
    spots: [{ key: 'fridge', room: 'kitchen', stand: { at: [-7.42, 0, -4.25], yaw: 180 }, clip: 'clip.stand_hips_back', lookAt: [-7.42, 1.0, -4.95], sniff: 'fridge' }],
  },
  wash_up: {
    label: 'washing up',
    spots: [{
      key: 'sink', room: 'kitchen', stand: { at: [-4.6, 0, -4.3], yaw: 180 }, clip: 'clip.stand_relaxed', upper: WASH_CLIP, upperFallback: COOK_CLIP,
      lookAt: [-4.6, 0.85, -4.9], sniff: 'sink',
    }],
  },
  eat: { label: 'eating', spots: DINING.map((d) => diningSeat(d, EAT_CLIP)) },
  tv: {
    label: 'watching TV',
    spots: [
      couchSeat('seat_middle', 'clip.sit_couch', 'couch', { lookAt: TV_LOOK }),
      couchSeat('seat_left', 'clip.sit_couch', 'couch', { lookAt: TV_LOOK }),
      couchSeat('seat_right', 'clip.sit_couch', 'couch', { lookAt: TV_LOOK }),
    ],
  },
  phone: {
    label: 'on her phone',
    spots: [
      couchSeat('seat_left', 'clip.sit_couch', 'couch', { upper: 'clip.scrolling_phone', handProp: 'phone' }),
      couchSeat('seat_right', 'clip.sit_couch', 'couch', { upper: 'clip.scrolling_phone', handProp: 'phone' }),
      {
        key: 'counter', room: 'kitchen', stand: { at: [-5.6, 0, -4.15], yaw: 0 }, clip: 'clip.lean_wall', upper: 'clip.scrolling_phone', handProp: 'phone',
        seat: { piece: 'Kitchen counter', anchor: 'lean_front' }, sniff: 'sink',
      },
    ],
  },
  game_desk: {
    label: 'gaming',
    spots: [
      {
        key: 'gaming chair', room: 'gameroom', stand: { at: [4.3, 0, -2.7], yaw: -90 }, clip: 'clip.typing',
        seat: { piece: 'Gaming chair', anchor: 'seat' }, lookAt: [3.5, 1.05, -3.3], sniff: 'desk',
      },
      {
        key: 'desk chair', room: 'bedroom', stand: { at: [1.35, 0, 4.3], yaw: 0 }, clip: 'clip.typing',
        seat: { piece: 'Desk chair', anchor: 'seat' }, lookAt: [0.77, 0.95, 5.0], sniff: 'desk',
      },
    ],
  },
  read: {
    label: 'reading',
    spots: [
      couchSeat('seat_right', 'clip.sit_couch', 'couch', { upper: READ_CLIP, upperFallback: 'clip.hold_phone' }),
      {
        key: 'bed:edge', room: 'bedroom', stand: { at: [-0.07, 0, 4.15], yaw: 0 }, clip: 'clip.sit_bed_edge', upper: READ_CLIP, upperFallback: 'clip.hold_phone',
        seat: { piece: 'Bed', anchor: 'edge_right' }, sniff: 'bed',
      },
    ],
  },
  stretch: {
    label: 'stretching',
    spots: [
      // West of the bean bag (6.3, −2.9), on the rug's open half.
      { key: 'gameroom rug', room: 'gameroom', stand: { at: [5.25, 0, -2.3], yaw: 180 }, clip: 'clip.stretch', sniff: 'window' },
      { key: 'bedroom floor', room: 'bedroom', stand: { at: [2.4, 0, 3.0], yaw: 90 }, clip: 'clip.stretch', sniff: 'window' },
    ],
  },
  laundry: {
    label: 'folding laundry',
    spots: [{
      key: 'bed foot', room: 'bedroom', stand: { at: [1.12, 0, 2.95], yaw: -90 }, clip: 'clip.stand_relaxed', upper: FOLD_CLIP, upperFallback: COOK_CLIP,
      lookAt: [0.6, 0.6, 2.95], sniff: 'laundry',
    }],
  },
  call: {
    label: 'on a call',
    spots: [
      { key: 'living corner', room: 'living', stand: { at: [-2.4, 0, 3.6], yaw: 160 }, clip: 'clip.phone_call', handProp: 'phone', sniff: 'window' },
      { key: 'entrance', room: 'entrance', stand: { at: [6.0, 0, 2.8], yaw: 120 }, clip: 'clip.phone_call', handProp: 'phone', sniff: 'window' },
    ],
  },
  mirror: {
    label: 'at the mirror',
    spots: [
      {
        key: 'bedroom mirror', room: 'bedroom', stand: { at: [1.82, 0, 1.45], yaw: 180 }, clip: 'clip.stand_relaxed', upper: BRUSH_CLIP,
        upperFallback: 'clip.idle_adjust_hair', lookAt: [1.82, 1.5, 0.82], sniff: 'mirror',
      },
      {
        key: 'vanity', room: 'bathroom', stand: { at: [0.69, 0, -2.6], yaw: -90 }, clip: 'clip.stand_relaxed', upper: BRUSH_CLIP,
        upperFallback: 'clip.idle_adjust_hair', lookAt: [0.07, 1.5, -2.6], sniff: 'mirror',
      },
    ],
  },
  window: {
    label: 'at the window',
    spots: [
      { key: 'living window', room: 'living', stand: { at: [-3.4, 0, 4.78], yaw: 0 }, clip: 'clip.idle_breathing', lookAt: [-3.4, 1.5, 6.5], sniff: 'window' },
      { key: 'west window', room: 'living', stand: { at: [-7.25, 0, 3.8], yaw: -90 }, clip: 'clip.idle_breathing', lookAt: [-9, 1.5, 3.8], sniff: 'window' },
    ],
  },
  bed_phone: {
    label: 'in bed with her phone',
    spots: [
      bedLie('left', 'clip.lay_front', { handProp: 'phone' }),
      bedLie('right', 'clip.lay_front', { handProp: 'phone' }),
    ],
  },
  sleep: {
    label: 'asleep',
    spots: [bedLie('left', 'clip.cov_side_sleep'), bedLie('right', 'clip.cov_side_sleep')],
  },
  away: { label: 'out', spots: [] },
};

/** Activities that happen in the house (every one but 'away'). */
export const HOUSE_ACTIVITIES = (Object.keys(ACTIVITIES) as ActivityId[]).filter((a) => a !== 'away');

/** The coffee table's spot in free roam (the films' layout has it at z 2.7). */
export const ROAM_COFFEE_TABLE: Vec3 = [-5.3, 0.012, 3.15];

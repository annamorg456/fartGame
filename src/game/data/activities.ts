// Where and how Sophie does each activity (docs/GAME_PLAN.md §4.1): the spot she walks to, her clip there (a seat on
// the couch, an upper-body loop for the phone or the pan), what she looks at, and the Sniff cut scene's staging.
// House coordinates (data/house.ts). In free roam the coffee table stands 0.45 m nearer the TV than in the films'
// layout, so there is a walking strip in front of the couch.
import type { Vec3 } from '../../document/types.ts';
import type { ActivityId } from '../core/schedule.ts';
import type { Spot } from './house.ts';

export type SniffStaging = 'stove' | 'couch' | 'fridge';

export interface Staging {
  label: string;
  /** Where she stands (or stands up from, in front of her seat). */
  stand: Spot;
  /** Her clip there (standing), or the seated clip with `seat`. */
  clip: string;
  /** An upper-body loop over it (the phone, stirring the pan). */
  upper?: string;
  handProp?: 'phone' | 'none';
  seat?: { piece: string; anchor: string };
  lookAt?: Vec3;
  sniff: SniffStaging;
}

/** The new pipeline clip for stirring a pan (an upper-body loop); idle hands until it is built. */
export const COOK_CLIP = 'clip.cook_stir';
/** The couch seats' front (the coffee table moved toward the TV leaves a strip at z ≈ 2.45). */
const COUCH_FRONT_Z = 2.45;

export const STAGING: Readonly<Record<ActivityId, Staging>> = {
  cook: {
    label: 'cooking', stand: { at: [-6.74, 0, -4.3], yaw: 180 }, clip: 'clip.stand_relaxed', upper: COOK_CLIP,
    lookAt: [-6.62, 0.92, -4.86], sniff: 'stove',
  },
  fridge: {
    label: 'at the fridge', stand: { at: [-7.42, 0, -4.25], yaw: 180 }, clip: 'clip.thinking', lookAt: [-7.42, 1.2, -4.95], sniff: 'fridge',
  },
  tv: {
    label: 'watching TV', stand: { at: [-5.3, 0, COUCH_FRONT_Z], yaw: 0 }, clip: 'clip.sit_couch',
    seat: { piece: 'Couch', anchor: 'seat_middle' }, lookAt: [-5.3, 0.95, 5.0], sniff: 'couch',
  },
  phone: {
    label: 'on her phone', stand: { at: [-4.71, 0, COUCH_FRONT_Z], yaw: 0 }, clip: 'clip.sit_couch', upper: 'clip.scrolling_phone',
    handProp: 'phone', seat: { piece: 'Couch', anchor: 'seat_left' }, sniff: 'couch',
  },
};

/** The coffee table's spot in free roam (the films' layout has it at z 2.7). */
export const ROAM_COFFEE_TABLE: Vec3 = [-5.3, 0.012, 3.15];

// The contract's positions (core/contracts.ts PositionId) in the stink model (core/stink.ts, docs/GAME_PLAN.md §7.1):
// each session position's strength per fart and build-up. Pure.
import type { PositionId as ContractPosition } from './contracts.ts';
import type { PositionId as StinkPosition } from './stink.ts';

export const POSITION_STINK: Readonly<Record<ContractPosition, StinkPosition>> = {
  floor_facesit: 'faceSitSquat',
  real_sit: 'faceSitReal',
  // Movie night: she really sits on him on the couch, her full weight.
  couch_sit: 'faceSitReal',
  bed_facesit: 'faceSitSquat',
  all_fours: 'allFours',
  behind_chair: 'chair',
  hip_sniff: 'hipSniff',
  seat_box: 'seatBox',
  dutch_oven: 'dutchOven',
  fart_box: 'fartBox',
  gas_mask: 'gasMask',
  passing: 'passing',
  // Her butt as his pillow: his face buried in it. Under the duvet nothing of it gets out.
  bed_pillow: 'faceSitSquat',
  dutch_flat: 'dutchOven',
};

/** The face-sits (the escalation's "fart box or keep face-sitting?" applies to them). */
export const FACE_SITS: readonly ContractPosition[] = ['floor_facesit', 'real_sit', 'couch_sit', 'bed_facesit'];

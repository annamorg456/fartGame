// The game's shared types (docs/GAME_PLAN.md §3, §4, §6): his look and settings, the girls' state, the save. Pure data.
import type { GirlId } from './contracts.ts';

export type ToleranceId = 'glass' | 'light' | 'average' | 'tough' | 'iron';
export type DressLevel = 'dressed' | 'underwear' | 'bare';
export type BodyType = 'normal' | 'skinny' | 'built' | 'fit';
export type HairCut = 'short' | 'side_part';
export type Underwear = 'boxer_briefs' | 'trunks' | 'briefs';

/** His look, picked in the creator (light skin and brown eyes are fixed: CLAUDE.md fixed rules). */
export interface HisLook {
  name: string;
  /** One of the four library faces (0–3). */
  face: number;
  hair: HairCut;
  hairColor: string;
  body: BodyType;
  underwear: Underwear;
  underwearColor: string;
}

export type FoodId = 'beans' | 'eggs' | 'broccoli' | 'fizzy' | 'cheese' | 'garlic' | 'shake' | 'curry';

/** Food on its way through her (docs/GAME_PLAN.md §6): its gas arrives at `readyAt` (game minutes since day 1, 00:00). */
export interface Digesting {
  food: FoodId;
  readyAt: number;
  gas: number;
}

export interface GirlState {
  /** Gas tank 0–100. */
  gas: number;
  /** Mood 0–100. */
  mood: number;
  digesting: Digesting[];
  /** The food whose gas she carries (changes the stink and the kinds), or null. */
  flavour: FoodId | null;
  /** What he gave her lately, and when (game minutes): bedtime blames it (core/bedScene.ts). */
  eaten?: Array<{ food: FoodId; at: number }>;
}

export interface Stats {
  sessions: number;
  faints: number;
  sniffs: number;
  fed: number;
}

export interface SaveState {
  /** 2: every girl's state (lane LB). A version-1 save (S1: Sophie only) is migrated on load (core/save.ts). */
  version: 2;
  him: HisLook;
  tolerance: ToleranceId;
  dress: DressLevel;
  /** Game time: minutes since day 1, 00:00 (day = floor(time / 1440) + 1). */
  time: number;
  /** His stink meter 0–100 (drains slowly between sessions). */
  meter: number;
  /** Every girl's tank, mood and digestion (the sister's gas is never used: she never farts). */
  girls: Record<GirlId, GirlState>;
  /** Today's fridge (restocked each morning). */
  fridge: FoodId[];
  /** The day the fridge was last stocked. */
  fridgeDay: number;
  /** Most farts before a faint, per tolerance level. */
  records: Partial<Record<ToleranceId, number>>;
  stats: Stats;
  seed: number;
}

/** S1's save (version 1: one girl, Sophie). `parseSave` migrates it to the current version. */
export interface SaveStateV1 extends Omit<SaveState, 'version' | 'girls'> {
  version: 1;
  sophie: GirlState;
}

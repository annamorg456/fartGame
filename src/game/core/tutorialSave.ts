// The tutorial's world and the one after it (docs/work/W2-tutorial.md): the tutorial plays on a throwaway save (never
// written: world/store.ts `tutorial`) with what it needs forced, so it stays short: his look and dress level from the
// creator, Glass nose for the session whatever the creator picked, Sophie nearly empty (the food is what fills her) and a
// fridge with foods she eats; her food digests at once and she gets the gas her storm and the session need. When it
// ends, a brand new game starts from the creator's choices alone: day 1, 08:00, nothing counted from the tutorial. Pure.
import { FOOD_IDS, type Taste } from '../data/foods.ts';
import { stockDay, withGirl } from './gas.ts';
import { newSave } from './save.ts';
import type { DressLevel, FoodId, GirlState, HisLook, SaveState, ToleranceId } from './types.ts';

/** What the creator picked (ui/Creator.tsx's CreatorResult). */
export interface NewGameChoice {
  him: HisLook;
  tolerance: ToleranceId;
  dress: DressLevel;
}

/** The tutorial's session: a low tolerance, so he passes out after a few farts. */
export const TUTORIAL_TOLERANCE: ToleranceId = 'glass';
/** Her gas at the start (nearly empty: no fart before the food; the runtime keeps random farts off anyway). */
export const TUTORIAL_START_GAS = 8;
export const TUTORIAL_START_MOOD = 70;
/** Her gas once the talk starts (her storm comes at the end of it). */
export const STORM_GAS_FORCED = 70;
/** Her gas and mood before the Sniff (so "want more?" is asked and the session has gas to make him pass out). */
export const SESSION_GAS_FORCED = 100;
export const SESSION_MOOD_FORCED = 75;
/** Foods in the tutorial's fridge. */
export const TUTORIAL_FRIDGE_SIZE = 4;

/** The tutorial's fridge: her favourites first, then other foods she eats; never the one she refuses. */
export function tutorialFridge(taste: Taste, size = TUTORIAL_FRIDGE_SIZE): FoodId[] {
  const others = FOOD_IDS.filter((f) => !taste.favourites.includes(f));
  return [...taste.favourites, ...others].filter((f) => f !== taste.refuses).slice(0, size);
}

/** The throwaway save the tutorial plays on. */
export function tutorialSave(choice: NewGameChoice, taste: Taste, seed: number): SaveState {
  const base = newSave({ ...choice, tolerance: TUTORIAL_TOLERANCE, seed });
  const stocked: SaveState = { ...base, fridge: tutorialFridge(taste), fridgeDay: stockDay(base.time) };
  return withGirl(stocked, 'sophie', (g) => ({ ...g, gas: TUTORIAL_START_GAS, mood: TUTORIAL_START_MOOD }));
}

/** The brand new game after the tutorial: the creator's choices only (the tutorial's save is not looked at). */
export function freshSave(choice: NewGameChoice, seed: number): SaveState {
  return newSave({ him: choice.him, tolerance: choice.tolerance, dress: choice.dress, seed });
}

/** Everything she is digesting arrives now (the tutorial's "food digests at once"): the gas, the flavour of the last. */
export function digestNow(girl: GirlState): GirlState {
  if (!girl.digesting.length) return girl;
  const last = [...girl.digesting].sort((a, b) => a.readyAt - b.readyAt).at(-1)!;
  const gas = girl.digesting.reduce((s, d) => s + d.gas, girl.gas);
  return { ...girl, gas: Math.min(100, gas), digesting: [], flavour: last.food };
}

/** At least `gas` and `mood` (never lowers them). */
export function atLeast(girl: GirlState, gas: number, mood = 0): GirlState {
  if (girl.gas >= gas && girl.mood >= mood) return girl;
  return { ...girl, gas: Math.max(girl.gas, Math.min(100, gas)), mood: Math.max(girl.mood, Math.min(100, mood)) };
}

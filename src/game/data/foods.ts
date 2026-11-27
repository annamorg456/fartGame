// The food table (docs/GAME_PLAN.md §6): gas, how long it takes (game minutes), how stinky it makes her, the kinds it
// leans to. And each girl's taste. Pure data.
import type { GirlId } from '../core/contracts.ts';
import type { FoodId } from '../core/types.ts';

export type FartKind = 'puff' | 'squeak' | 'sputter' | 'wet' | 'silent' | 'long' | 'deadly';

export interface Food {
  id: FoodId;
  name: string;
  /** Short line shown when she eats it. */
  blurb: string;
  gas: number;
  readyMinutes: number;
  stink: number;
  /** The kinds it leans to (weighted up when her gas carries this flavour). */
  leans: readonly FartKind[];
  icon: string;
}

export const FOODS: Readonly<Record<FoodId, Food>> = {
  beans: { id: 'beans', name: 'Beans', blurb: 'A whole can of beans.', gas: 35, readyMinutes: 180, stink: 1.2, leans: ['long'], icon: '🫘' },
  eggs: { id: 'eggs', name: 'Eggs', blurb: 'Two boiled eggs.', gas: 25, readyMinutes: 120, stink: 1.4, leans: ['silent'], icon: '🥚' },
  broccoli: { id: 'broccoli', name: 'Broccoli', blurb: 'A bowl of broccoli.', gas: 20, readyMinutes: 120, stink: 1.1, leans: ['puff', 'squeak'], icon: '🥦' },
  fizzy: { id: 'fizzy', name: 'Fizzy drink', blurb: 'A cold fizzy drink.', gas: 15, readyMinutes: 30, stink: 1.0, leans: ['squeak', 'puff'], icon: '🥤' },
  cheese: { id: 'cheese', name: 'Cheese', blurb: 'A plate of strong cheese.', gas: 20, readyMinutes: 180, stink: 1.3, leans: ['deadly'], icon: '🧀' },
  garlic: { id: 'garlic', name: 'Garlic and onion', blurb: 'Garlic bread with onions.', gas: 15, readyMinutes: 60, stink: 1.25, leans: ['wet'], icon: '🧄' },
  shake: { id: 'shake', name: 'Protein shake', blurb: 'A big protein shake.', gas: 30, readyMinutes: 120, stink: 1.3, leans: ['wet', 'long'], icon: '🥛' },
  curry: { id: 'curry', name: 'Curry', blurb: 'A spicy curry.', gas: 30, readyMinutes: 120, stink: 1.2, leans: ['sputter'], icon: '🍛' },
};

export const FOOD_IDS = Object.keys(FOODS) as FoodId[];

export interface Taste {
  favourites: readonly FoodId[];
  refuses: FoodId;
}

/** Sophie likes curry and cheese, and will not touch eggs. */
export const SOPHIE_TASTE: Taste = { favourites: ['curry', 'cheese'], refuses: 'eggs' };

/**
 * Every girl's taste (lane LB's stand-in: lane LA's profiles, data/girls.ts, give each girl her favourite and refused
 * foods; LC keeps one of the two at the merge).
 */
export const GIRL_TASTES: Readonly<Record<GirlId, Taste>> = {
  sophie: SOPHIE_TASTE,
  chiara: { favourites: ['cheese', 'fizzy'], refuses: 'garlic' },
  kiki: { favourites: ['fizzy', 'beans'], refuses: 'broccoli' },
  elena: { favourites: ['shake', 'eggs'], refuses: 'cheese' },
  maya: { favourites: ['broccoli', 'curry'], refuses: 'beans' },
};

export const tasteOf = (girl: GirlId): Taste => GIRL_TASTES[girl];

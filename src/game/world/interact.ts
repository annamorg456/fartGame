// What E and F do in free roam (docs/GAME_PLAN.md §4.1, §6): near the fridge E opens it; near Sophie E gives her the
// food he carries (she eats, the gas comes after the digestion delay) or talks to her; F (or the big button) while
// the Sniff prompt is up plays the Sniff cut scene.
import { FOODS, SOPHIE_TASTE } from '../data/foods.ts';
import { feed } from '../core/gas.ts';
import type { FoodId } from '../core/types.ts';
import { input } from './input.ts';
import { roamWorld } from './roam.ts';
import { game } from './store.ts';

/** The fridge's front, where he stands to open it. */
const FRIDGE = { x: -7.42, z: -4.25 };
const NEAR_FRIDGE = 1.3;
const NEAR_HER = 1.7;

export interface InteractHooks {
  sniff: () => void;
  eat: (food: FoodId) => void;
  talk: () => void;
}

let hooks: InteractHooks | null = null;

export function setInteractHooks(h: InteractHooks): void {
  hooks = h;
}

/** One frame of free roam's interactions (after him and Sophie moved). */
export function interactFrame(): void {
  const w = roamWorld();
  const g = game.get();
  if (!w || g.phase !== 'roam' || g.dialog || g.fridgeOpen) return;
  const p = w.player;
  const nearFridge = Math.hypot(p.x - FRIDGE.x, p.z - FRIDGE.z) < NEAR_FRIDGE;
  const nearHer = Math.hypot(p.x - w.sophie.x, p.z - w.sophie.z) < NEAR_HER && w.sophie.state === 'doing';
  const sniffing = g.prompt?.kind === 'sniff';
  if (sniffing && input.take('KeyF')) {
    game.set({ prompt: null });
    hooks?.sniff();
    return;
  }
  let label: string | null = null;
  if (nearHer && g.carrying) label = `Give the ${FOODS[g.carrying].name.toLowerCase()} to Sophie`;
  else if (nearFridge) label = 'Open the fridge';
  else if (nearHer) label = 'Talk to Sophie';
  if (!sniffing) {
    if (label && (g.prompt?.label !== label)) game.set({ prompt: { kind: 'use', label, until: Infinity } });
    else if (!label && g.prompt?.kind === 'use') game.set({ prompt: null });
  }
  if (!input.take('KeyE') || !label) return;
  if (nearHer && g.carrying) give(g.carrying);
  else if (nearFridge) game.set({ fridgeOpen: true, prompt: null });
  else if (nearHer) hooks?.talk();
}

/** He takes a food from the fridge (one at a time). */
export function takeFood(food: FoodId): void {
  game.set({ carrying: food, fridgeOpen: false });
  game.toast(`You took the ${FOODS[food].name.toLowerCase()}. Bring it to Sophie (E).`);
}

function give(food: FoodId): void {
  const save = game.get().save;
  if (!save) return;
  const result = feed(save, food, SOPHIE_TASTE);
  if (!result.ok) {
    game.set({ save: result.save });
    if (result.reason === 'refused') {
      game.set({
        dialog: {
          speaker: 'Sophie', text: `${FOODS[food].name}? No way. Not even for you.`, choices: [{ id: 'ok', label: 'Fair enough.' }],
          onPick: () => undefined,
        },
      });
    } else game.set({ carrying: null });
    return;
  }
  game.set({ save: result.save, carrying: null, prompt: null });
  const f = FOODS[food];
  const hours = f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`;
  game.toast(`${result.favourite ? 'Her favourite! ' : ''}Sophie eats the ${f.name.toLowerCase()}. +${f.gas} gas in ${hours}.`, 4);
  hooks?.eat(food);
}

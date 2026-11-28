// What E and F do in free roam (docs/GAME_PLAN.md §4.1, §6): near the fridge E opens it; near a girl E gives her the
// food he carries (she eats, the gas comes after the digestion delay) or talks to her; near the bed E sleeps (the day
// ends); F (or the big button) while the Sniff prompt is up plays the Sniff cut scene for the girl who farted.
import type { GirlId } from '../core/contracts.ts';
import { feed } from '../core/gas.ts';
import type { FoodId } from '../core/types.ts';
import { FOODS, tasteOf } from '../data/foods.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { BED_SPOT } from '../data/house.ts';
import type { Girl } from './girl.ts';
import { input } from './input.ts';
import { roamWorld } from './roam.ts';
import { game } from './store.ts';
import { talkTo } from './talk.ts';
import { canSleep } from './dayEnd.ts';
import { emitWorld } from './events.ts';

/** The fridge's front, where he stands to open it. */
const FRIDGE = { x: -7.42, z: -4.25 };
const NEAR_FRIDGE = 1.3;
const NEAR_HER = 1.7;
const NEAR_BED = 1.1;
/** How long she eats (s). */
const EAT_SECONDS = 6;

export interface InteractHooks {
  sniff: () => void;
  /** S1: told that she ate (the girl eats in here now; the hook is only told). */
  eat: (food: FoodId) => void;
  /** S1: talking to Sophie (the talk opens in here now for every girl; the hook is unused). */
  talk: () => void;
  /** E on the bed: he goes to sleep (world/dayEnd.ts). */
  sleep?: () => void;
}

let hooks: InteractHooks | null = null;
let sleepHook: (() => void) | null = null;

export function setInteractHooks(h: InteractHooks): void {
  hooks = h;
}

/** The bed's E (lane LB's day end; kept apart so a screen's hooks never drop it). */
export function setSleepHook(fn: () => void): void {
  sleepHook = fn;
}

/** The girl he would talk to or feed now: the nearest one in the house, doing something, within reach. */
function nearestGirl(p: { x: number; z: number }, girls: readonly Girl[]): Girl | null {
  let best: Girl | null = null;
  let bestD = NEAR_HER;
  for (const g of girls) {
    if (g.mode !== 'doing') continue;
    const d = Math.hypot(p.x - g.x, p.z - g.z);
    if (d < bestD) {
      bestD = d;
      best = g;
    }
  }
  return best;
}

/** One frame of free roam's interactions (after him and the girls moved). */
export function interactFrame(): void {
  const w = roamWorld();
  const g = game.get();
  if (!w || g.phase !== 'roam' || g.dialog || g.fridgeOpen) return;
  const p = w.player;
  const nearFridge = Math.hypot(p.x - FRIDGE.x, p.z - FRIDGE.z) < NEAR_FRIDGE;
  // The bed's E only when he can sleep (20:00 to 06:00).
  const nearBed = Math.hypot(p.x - BED_SPOT.at[0], p.z - BED_SPOT.at[2]) < NEAR_BED && canSleep(g.save?.time ?? 0);
  const her = nearestGirl(p, w.household.present());
  const name = her ? GIRL_LOOKS[her.id].name : '';
  const sniffing = g.prompt?.kind === 'sniff';
  if (sniffing && input.take('KeyF')) {
    game.set({ prompt: null });
    hooks?.sniff();
    return;
  }
  let label: string | null = null;
  if (her && g.carrying) label = `Give the ${FOODS[g.carrying].name.toLowerCase()} to ${name}`;
  else if (nearFridge) label = 'Open the fridge';
  // At night by his side of the bed, sleeping wins over talking (she may be lying in the bed right beside it).
  else if (nearBed) label = 'Sleep (end the day)';
  else if (her) label = `Talk to ${name}`;
  if (!sniffing) {
    if (label && (g.prompt?.label !== label)) game.set({ prompt: { kind: 'use', label, until: Infinity } });
    else if (!label && g.prompt?.kind === 'use') game.set({ prompt: null });
  }
  if (!input.take('KeyE') || !label) return;
  if (her && g.carrying) give(her, g.carrying);
  else if (nearFridge) game.set({ fridgeOpen: true, prompt: null });
  else if (nearBed) (sleepHook ?? hooks?.sleep)?.();
  else if (her) talkTo(her.id);
}

/** He takes a food from the fridge (one at a time). */
export function takeFood(food: FoodId): void {
  game.set({ carrying: food, fridgeOpen: false });
  game.toast(`You took the ${FOODS[food].name.toLowerCase()}. Bring it to one of the girls (E).`);
}

function give(her: Girl, food: FoodId): void {
  const save = game.get().save;
  const w = roamWorld();
  if (!save || !w) return;
  const id: GirlId = her.id;
  const name = GIRL_LOOKS[id].name;
  const result = feed(save, food, tasteOf(id), id);
  if (!result.ok) {
    game.set({ save: result.save });
    if (result.reason === 'refused') {
      game.set({
        dialog: {
          speaker: name, text: `${FOODS[food].name}? No way. Not even for you.`, choices: [{ id: 'ok', label: 'Fair enough.' }],
          onPick: () => undefined,
        },
      });
    } else game.set({ carrying: null });
    return;
  }
  game.set({ save: result.save, carrying: null, prompt: null });
  emitWorld({ kind: 'fed', girl: id });
  const f = FOODS[food];
  const hours = f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`;
  if (id === 'chiara') game.toast(`${result.favourite ? 'Her favourite! ' : ''}${name} eats the ${f.name.toLowerCase()}. She looks happier.`, 4);
  else game.toast(`${result.favourite ? 'Her favourite! ' : ''}${name} eats the ${f.name.toLowerCase()}. +${f.gas} gas in ${hours}.`, 4);
  // The girl eats here; the S1 hook (GameApp: Sophie eats) is not called, or Sophie would eat Kiki's food too.
  her.eat(w.ctx(), 'clip.eat_hand_to_mouth', EAT_SECONDS);
}

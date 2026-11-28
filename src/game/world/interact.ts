// What E and F do in free roam (docs/GAME_PLAN.md §4.1, §6): near the fridge E opens it; near a girl E gives her the
// food he carries (she eats, the gas comes after the digestion delay) or talks to her; near the bed E sleeps (the day
// ends); F (or the big button) while the Sniff prompt is up plays the Sniff cut scene for the girl who farted.
import type { GirlId } from '../core/contracts.ts';
import { feed } from '../core/gas.ts';
import type { FoodId } from '../core/types.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { BED_SPOT } from '../data/house.ts';
import type { Girl } from './girl.ts';
import { input } from './input.ts';
import { roamWorld } from './roam.ts';
import { game } from './store.ts';
import { lineFor, talkTo } from './talk.ts';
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

/**
 * How much E would mean `target` from where he stands: its distance, longer the further it is from where he faces
 * (twice as far at 90 degrees). The fridge stands right beside the stove, so distance alone picked the wrong one.
 */
export function reachScore(p: { x: number; z: number; yaw: number }, target: { x: number; z: number }): number {
  const dx = target.x - p.x;
  const dz = target.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const cos = (Math.sin(p.yaw) * dx + Math.cos(p.yaw) * dz) / d;
  const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
  return d * (1 + angle / (Math.PI / 2));
}

/** One frame of free roam's interactions (after him and the girls moved). */
export function interactFrame(): void {
  const w = roamWorld();
  const g = game.get();
  if (!w || g.phase !== 'roam' || g.dialog || g.fridgeOpen) return;
  const p = w.player;
  const toFridge = Math.hypot(p.x - FRIDGE.x, p.z - FRIDGE.z);
  // The bed's E only when he can sleep (20:00 to 06:00).
  const nearBed = Math.hypot(p.x - BED_SPOT.at[0], p.z - BED_SPOT.at[2]) < NEAR_BED && canSleep(g.save?.time ?? 0);
  const her = nearestGirl(p, w.household.present());
  const name = her ? GIRL_LOOKS[her.id].name : '';
  // The fridge stands right beside the stove: of the two (her, the fridge), E uses the one he is nearer to and facing.
  const nearFridge = toFridge < NEAR_FRIDGE && (!her || reachScore(p, FRIDGE) < reachScore(p, her));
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
  const result = feed(save, food, GIRLS[id].taste, id);
  if (!result.ok) {
    game.set({ save: result.save });
    if (result.reason === 'refused') {
      const text = lineFor('refused', id, `${FOODS[food].name}? No way. Not even for you.`, { food: FOODS[food].name.toLowerCase() });
      game.set({ dialog: { speaker: name, text, choices: [{ id: 'ok', label: 'Fair enough.' }], onPick: () => undefined } });
    } else game.set({ carrying: null });
    return;
  }
  game.set({ save: result.save, carrying: null, prompt: null });
  emitWorld({ kind: 'fed', girl: id });
  const f = FOODS[food];
  const hours = f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`;
  const said = lineFor(result.favourite ? 'fed_favourite' : 'fed', id, 'Thanks.', { food: f.name });
  if (id === 'chiara') game.toast(`${name}: "${said}" (She looks happier.)`, 4.5);
  else game.toast(`${name}: "${said}" (+${f.gas} gas in ${hours}${result.favourite ? ', her favourite' : ''})`, 4.5);
  her.eat(w.ctx(), 'clip.eat_hand_to_mouth', EAT_SECONDS);
}

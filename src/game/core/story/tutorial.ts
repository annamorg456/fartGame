// The tutorial's hints (docs/GAME_PLAN.md §9 chapter 1; GAME_LANES LA 5): short lines at the top of the screen that
// teach the loop in order (look, POV, the fridge, feeding her, digestion, the Sniff button, "want more?", the bar),
// plus a few later ones (the phone, requests, the menu). Each shows when it fits and until it is done or it has been
// on screen long enough; seen hints never come back. Settings can turn them off. Pure.
import type { ChapterId } from '../contracts.ts';

export interface HintWorld {
  /** 'roam', 'session', 'cutscene'… (the game's phase). */
  phase: string;
  chapter: ChapterId;
  counts: Readonly<Record<string, number>>;
  flags: readonly string[];
  carrying: boolean;
  sniffPrompt: boolean;
}

export interface Hint {
  id: string;
  text: string;
  when(w: HintWorld): boolean;
  done(w: HintWorld): boolean;
}

const n = (w: HintWorld, k: string): number => w.counts[k] ?? 0;
const roam = (w: HintWorld): boolean => w.phase === 'roam';

export const HINTS: readonly Hint[] = [
  { id: 'sniff', text: 'She just farted! Press F (or the big SNIFF button) within 4 seconds to go and sniff.', when: (w) => w.sniffPrompt, done: (w) => n(w, 'sniff') > 0 },
  { id: 'look', text: 'WASD to walk, Shift to sneak. Click the view, then move the mouse to look around.', when: (w) => roam(w) && w.chapter === 1, done: () => false },
  { id: 'pov', text: 'Press V to see through his eyes. V again for the camera behind him.', when: (w) => roam(w) && w.chapter === 1, done: (w) => n(w, 'pov') > 0 },
  { id: 'fridge', text: 'Sophie is hungry. Walk to the fridge in the kitchen and press E to take something.', when: (w) => roam(w) && !w.carrying, done: (w) => n(w, 'fed') > 0 },
  { id: 'give', text: 'Now bring it to Sophie and press E next to her. Her favourites are marked with a heart.', when: (w) => roam(w) && w.carrying, done: (w) => n(w, 'fed') > 0 },
  { id: 'digest', text: 'Food turns into gas after a while ("digesting" on the left). Stay close: when she lets one go, you\'ll know.', when: (w) => roam(w) && n(w, 'fed') > 0, done: (w) => n(w, 'sniff') > 0 },
  { id: 'want_more', text: 'After a sniff she may ask "want more?". Say yes and a session starts.', when: (w) => roam(w) && n(w, 'sniff') > 0, done: (w) => n(w, 'session') > 0 },
  { id: 'bar', text: 'You are her now. Space stops the cursor: the middle is DEADLY. More gas, wider middle. STRONG and DEADLY open a quick second bar.', when: (w) => w.phase === 'session', done: (w) => n(w, 'session') > 0 },
  { id: 'menu', text: 'Esc opens the menu: your chapter goals, settings, the keys, and these hints (off if you like).', when: (w) => roam(w) && n(w, 'session') > 0, done: () => false },
  { id: 'phone', text: 'Chiara put the delivery app on your phone. Press P to order food: it arrives in the fridge.', when: (w) => roam(w) && w.flags.includes('phone'), done: (w) => n(w, 'phone_order') > 0 },
  { id: 'requests', text: 'The girls sometimes ask for games. They\'re optional, and they pay off.', when: (w) => roam(w) && w.chapter !== 1, done: (w) => Object.keys(w.counts).some((k) => k.startsWith('req:')) },
  { id: 'friends', text: 'More girls, more gas. Feed the friends too: each has her own favourites and one food she refuses.', when: (w) => roam(w) && w.flags.includes('met:kiki'), done: () => false },
];

/** How long a hint stays up at most (s). */
export const HINT_SECONDS = 12;

/** The next hint to show (the first that fits, is not done and was not seen), or null. */
export function nextHint(w: HintWorld, seen: readonly string[]): Hint | null {
  return HINTS.find((h) => !seen.includes(h.id) && h.when(w) && !h.done(w)) ?? null;
}

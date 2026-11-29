// The free play picker and the clock skip, as shared state between the runtime and the screens (no React logic here):
// whether the scenario picker is open, and the runtime's "wait for gas" (free roam registers it; the HUD's button
// calls it). Plain zustand state and functions.
import { create } from 'zustand';
import { DEFAULT_CHOICE, type FreePlayChoice } from '../core/freeplay.ts';

interface FreePlayUi {
  /** The scenario picker is open (from the title or from free play's HUD). */
  open: boolean;
  /** The last choice (the picker opens on it). */
  choice: FreePlayChoice;
}

export const useFreePlayUi = create<FreePlayUi>()(() => ({ open: false, choice: DEFAULT_CHOICE }));

export function openFreePlay(): void {
  useFreePlayUi.setState({ open: true });
}

export function closeFreePlay(): void {
  useFreePlayUi.setState({ open: false });
}

/** The runtime's skip ahead until a girl has gas for a storm; null when the runtime has none. */
let waitHook: (() => void) | null = null;

export function setWaitHook(hook: (() => void) | null): void {
  waitHook = hook;
}

export const canWait = (): boolean => waitHook !== null;

export function waitForGas(): void {
  waitHook?.();
}

/** The runtime's way back to the title from free play (nothing saved); null when the runtime has none. */
let leaveHook: (() => void) | null = null;

export function setLeaveHook(hook: (() => void) | null): void {
  leaveHook = hook;
}

export function leaveToTitle(): void {
  leaveHook?.();
}

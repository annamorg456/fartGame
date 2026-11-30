// The player's settings that reach into the running world (lane LA's settings screen, wired at the merge): mouse
// sensitivity and invert Y for the camera, Auto timing for the bar, the smell clinic's training (extra meter points
// before a faint) and whether she asks about going bare in a session (core/bareAsk.ts). The settings and the story's progress push them here (ui/logic/runtime.ts); the world reads them
// each frame. Plain module state, no React.

import type { LightingLook } from '../core/daylight.ts';

export interface PlaySettings {
  /** Mouse sensitivity (1 = as built). */
  mouse: number;
  invertY: boolean;
  /** The bar times itself (§15.5: off by default). */
  autoBar: boolean;
  /** The smell clinic's training points (0–40): a fart's meter gain is divided by (100 + training) / 100. */
  training: number;
  /** The house's light: the clock's, or one look held (core/daylight.ts). */
  lighting: LightingLook;
  /** Things happen by themselves in free roam (the setting "Random events"): she asks about bed. */
  events: boolean;
  /** In a session she asks whether her underwear comes off (the setting "Ask about going bare"; on by default). */
  askBare: boolean;
}

let current: PlaySettings = { mouse: 1, invertY: false, autoBar: false, training: 0, lighting: 'cycle', events: true, askBare: true };

export const playSettings = (): PlaySettings => current;

export function setPlaySettings(next: Partial<PlaySettings>): void {
  current = { ...current, ...next };
}

/** A meter gain after the clinic's training (core/duel.ts guyGain divides the same way). */
export const trained = (gain: number, training = current.training): number => gain / ((100 + Math.max(0, training)) / 100);

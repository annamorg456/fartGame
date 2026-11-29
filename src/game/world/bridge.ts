// The running 3D world's services for the screens both runtimes share (E1: the studio runtime and the lean engine,
// src/game/engine): who is home (the HUD, the fridge), the best hit's replay (the result card), the audio bus for the
// game's own sounds (music, UI). Each runtime fills it in when it starts; the screens never import a runtime. No React.
import type { GirlId } from '../core/contracts.ts';

export interface RuntimeBridge {
  /** The girls in the house now. */
  home(): GirlId[];
  /** Replays the session's best hit (its time on the session's clock); null: no replay. */
  replay: ((bestAt: number) => Promise<void>) | null;
  /** The audio context and the bus to play into (null before the first gesture or without Web Audio). */
  audio(): { ctx: AudioContext; out: AudioNode } | null;
}

let current: RuntimeBridge = { home: () => [], replay: null, audio: () => null };

export const bridge = {
  get: (): RuntimeBridge => current,
  set(patch: Partial<RuntimeBridge>): void {
    current = { ...current, ...patch };
  },
};

// Dev/test hook (window.passOut) for the smoke check and console poking: start a game, press keys, read the state.
// Not shipped (main.tsx imports it only in dev).
import { playback } from '../../app/playback.ts';
import { docs } from '../../document/store.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { DressLevel, ToleranceId } from '../core/types.ts';
import { enterRoam } from '../world/flow.ts';
import { input } from '../world/input.ts';
import { roamWorld } from '../world/roam.ts';
import { game } from '../world/store.ts';
import { captureFrame } from './capture.tsx';

export function installGameDevHooks(): void {
  const api = {
    game,
    input,
    playback,
    docs,
    roam: roamWorld,
    /** The next drawn frame (canvas only, no HUD) as a PNG data URL. */
    capture: captureFrame,
    /** A new game with the default look, straight into free roam. */
    quickStart(o: { tolerance?: ToleranceId; dress?: DressLevel } = {}): Promise<void> {
      return enterRoam(newSave({ him: DEFAULT_LOOK, tolerance: o.tolerance ?? 'average', dress: o.dress ?? 'dressed', seed: 12345 }));
    },
    state() {
      const w = roamWorld();
      const g = game.get();
      return {
        phase: g.phase, camMode: g.camMode, prompt: g.prompt, dialog: g.dialog ? { speaker: g.dialog.speaker, text: g.dialog.text } : null,
        player: w ? { x: w.player.x, z: w.player.z, yaw: w.player.yaw, clip: w.player.clip } : null,
        save: g.save, time: playback.get().time, playing: playback.get().playing,
      };
    },
  };
  (window as unknown as { passOut: typeof api }).passOut = api;
}

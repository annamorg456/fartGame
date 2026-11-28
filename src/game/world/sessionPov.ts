// His eyes in a session (docs/GAME_PLAN.md §10; V): the position's POV lens held on air, or back to the film cameras.
// Off with Bare (the film cameras only, CLAUDE.md fixed rules) and where a position has no POV.
import { povAllowed } from '../core/dress.ts';
import type { GameKit } from '../kit/loadKit.ts';
import { holdCamera } from './scenes.ts';
import { useSessionUi } from './sessionUi.ts';
import { game } from './store.ts';

type Live = InstanceType<GameKit['LiveSession']>;

export class SessionPov {
  on = false;

  /** V: his eyes on (when allowed) or off, from scene time `now`. */
  toggle(live: Live, now: number): void {
    const save = game.get().save;
    if (!save) return;
    if (!this.on && !povAllowed(save.dress, 'session')) {
      game.toast('POV is off with Bare (the film cameras only).');
      return;
    }
    const pov = live.pov;
    if (!this.on && !pov) {
      game.toast('No POV in this position (the film cameras only).');
      return;
    }
    this.on = !this.on;
    holdCamera(this.on && pov ? pov.id : null, live.opening.id);
    live.holdPov(this.on ? now : null);
    useSessionUi.setState({ pov: this.on });
  }
}

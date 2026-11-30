// A position's intro cut scene on the lean runtime (W4: the bed face-sit's, scene/bedIntroScene.ts, baked as the set's
// `intro` part with W6's meta: line, lineAt, lineEnd, povAt, sitAt): played by the scene player before the session's
// setup; her line as a toast while the camera is on her, his eyes from the POV mark (never with Bare: the part's own
// side shot then), two seconds on the view after she sits, then the session. W6's SessionIntro (engine/sessionIntro.ts
// on its branch) plays the same parts with the dialog box: after the merge one of the two stays. No React.
import { input } from '../../world/input.ts';
import type { FartGirlId } from '../../core/contracts.ts';
import { GIRLS } from '../../data/girls.ts';
import { game } from '../../world/store.ts';
import { lineFor } from '../../world/talk.ts';
import { type ClipSet, clipOf } from '../clips.ts';
import type { ScenePart, ScenePlayer } from '../scenePlayer.ts';

const FALLBACK = 'Stay right there. Face on the pillow.';

/** Whether the set has an intro (the floor's E1 set has none: its session starts at once). */
export const hasIntro = (set: ClipSet): boolean => set.clips.has('intro/him') && set.clips.has('intro/camera') && !!set.meta['intro/him'];

export class PositionIntro {
  private readonly part: ScenePart;
  private lineShown = false;

  /** `povOk`: his eyes may go on air from the mark (not Bare). */
  constructor(private readonly player: ScenePlayer, set: ClipSet, private readonly povOk: boolean, private readonly girl: FartGirlId = 'sophie') {
    this.part = {
      name: 'intro', him: clipOf(set, 'intro/him'), her: clipOf(set, 'intro/her'), camera: clipOf(set, 'intro/camera'),
      pov: set.clips.get('intro/pov') ?? null, meta: set.meta['intro/him']!,
    };
  }

  start(): void {
    this.player.pov = false;
    this.player.play(this.part);
  }

  /** One frame; true once the intro is over (the session takes over). */
  frame(dt: number): boolean {
    if (game.get().paused) {
      input.endFrame();
      return false;
    }
    const meta = this.part.meta;
    const p = this.player;
    const lineAt = Number(meta.lineAt ?? 0.1);
    if (!this.lineShown && p.t >= lineAt) {
      this.lineShown = true;
      const key = typeof meta.line === 'string' ? meta.line : 'bed_climb';
      game.toast(`${GIRLS[this.girl].name}: "${lineFor(key, this.girl, FALLBACK)}"`, Math.max(1.6, Number(meta.lineEnd ?? 2.4) - lineAt + 0.8));
    }
    p.pov = this.povOk && !!this.part.pov && p.t >= Number(meta.povAt ?? Infinity);
    p.update(dt);
    input.endFrame();
    if (!p.done) return false;
    p.pov = false;
    return true;
  }
}

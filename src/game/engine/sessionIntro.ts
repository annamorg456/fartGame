// The lie-down cut scene before the floor face-sit on the lean runtime (docs/work/W6-session-place-and-bare.md §3):
// the session set's `intro` part (game-pack anims; scene/lieDownScene.ts), played by the scene player before the
// session's setup. Her line in the dialog box while the camera is on her ("Lay down, I've got a few for you."), he lies
// down, she steps over him, the camera on his eyes from the part's POV mark (never with Bare: the part's own side shot
// then), she sits down onto his face; two seconds on that view; then the session plays from her seated. No React.
import type { FartGirlId } from '../core/contracts.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { INTRO_LINE_BY_GIRL } from '../data/lines/intro.ts';
import { input } from '../world/input.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { say } from './bareQuestion.ts';
import { type ClipSet, clipOf } from './clips.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';

const LINE_FALLBACK = 'Lay down, I\'ve got a few for you.';
const FALLBACKS: Readonly<Record<string, string>> = { fours_couch: 'Back against the couch. I\'m coming to you.', fours_wall: 'Back against the wall. I\'m coming to you.' };

/** Whether the set has the intro (a set baked before W6 has none: the session starts at once). */
export const hasIntro = (set: ClipSet): boolean => set.clips.has('intro/him') && set.clips.has('intro/camera') && !!set.meta['intro/him'];

export class SessionIntro {
  private readonly part: ScenePart;
  private lineShown = false;

  /** `povOk`: his eyes go on air from the mark (core/dress.ts povAllowed: with every dress level, Bare included). */
  constructor(private readonly player: ScenePlayer, set: ClipSet, private readonly girl: FartGirlId, private readonly povOk: boolean) {
    this.part = {
      name: 'intro', him: clipOf(set, 'intro/him'), her: clipOf(set, 'intro/her'), camera: clipOf(set, 'intro/camera'),
      pov: set.clips.get('intro/pov') ?? null, meta: set.meta['intro/him']!,
    };
  }

  get duration(): number {
    return this.part.meta.duration;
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
      const key = typeof meta.line === 'string' ? meta.line : 'lie_down';
      // Her own line first (Sophie: the user's words), else her personality's pool.
      const text = (key === 'lie_down' ? INTRO_LINE_BY_GIRL[this.girl] : undefined) ?? lineFor(key, this.girl, FALLBACKS[key] ?? LINE_FALLBACK);
      say(GIRL_LOOKS[this.girl].name, text, Math.max(1.2, Number(meta.lineEnd ?? 2.4) - lineAt));
    }
    // His eyes from the mark, with every dress level (Bare too).
    p.pov = this.povOk && !!this.part.pov && p.t >= Number(meta.povAt ?? Infinity);
    p.update(dt);
    input.endFrame();
    if (!p.done) return false;
    p.pov = false;
    return true;
  }
}

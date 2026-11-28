// Playing a talk or story scene (SceneHost.playTalk; docs/GAME_PLAN.md §4.1, §9): the scene's people in the room
// (scene/talkScene.ts), the camera on whoever speaks (a close-up; the group's wide for him and between lines), each
// line in the dialog box (click or a key for the next), the speaker talking (the talking clip), then the scene's last
// choice if it has one; back to free roam where he stood. Resolves with the picked choice id, or null.
import type { CastId, TalkScene } from '../core/contracts.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { GUY_LOOKS } from '../data/guyLooks.ts';
import { editDoc } from './docEdit.ts';
import { kitReady, presetNow, resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { holdCamera, loadScene, playFilm } from './scenes.ts';
import { setSceneFocus } from './houseLights.ts';
import { game } from './store.ts';
import { useSceneLoading } from '../../viewport/loading/sceneLoading.ts';

/**
 * Resolves once no loading screen has been up for a moment (a first look at someone: their assets, shaders; a new time
 * of day's light set, which can come up a few frames after the scene), or after `maxMs`.
 */
function sceneReady(maxMs = 90_000, quietMs = 700): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    let quietSince = start;
    const check = (): void => {
      const now = performance.now();
      if (useSceneLoading.getState().visible) quietSince = now;
      if (now - quietSince >= quietMs || now - start > maxMs) resolve();
      else window.setTimeout(check, 100);
    };
    check();
  });
}

let playing = false;
/** When each cast member last spoke in a talk scene (performance.now ms). */
const spoke = new Map<CastId, number>();

/** A talk scene is playing (the director waits). */
export const talkRunning = (): boolean => playing;

/** `who` spoke in a talk scene within the last `ms` (the sister's "I'm out" is not said twice). */
export const spokeRecently = (who: CastId, ms = 20_000): boolean => performance.now() - (spoke.get(who) ?? -Infinity) < ms;

function nameOf(id: CastId): string {
  if (id === 'him') return game.get().save?.him.name || 'You';
  if (id === 'luca' || id === 'marco') return GUY_LOOKS[id].name;
  return GIRL_LOOKS[id].name;
}

export async function playTalk(scene: TalkScene): Promise<string | null> {
  const w = roamWorld();
  const save = game.get().save;
  if (!w || !save || playing) return null;
  playing = true;
  const back = { x: w.player.x, z: w.player.z, yaw: (w.player.yaw * 180) / Math.PI };
  try {
    const { kit } = await kitReady();
    const cast = [...new Set<CastId>([...scene.cast, ...scene.lines.map((l) => l.who)])];
    const set = kit.buildTalkScene({ him: save.him, dress: save.dress, preset: presetNow(), room: scene.room, cast });
    set.doc.timeline.loop = true;
    for (const g of w.household.present()) g.hold();
    game.set({ phase: 'cutscene', prompt: null });
    setSceneFocus({ x: set.himAt.x, z: set.himAt.z });
    loadScene(set.doc);
    playFilm(set.wide.id);
    // The first line waits for the scene (it used to show under the loading screen when someone new came in).
    await sceneReady();
    const talking = (who: CastId | null): void => {
      editDoc((d) => {
        for (const [id, entityId] of Object.entries(set.ids) as Array<[CastId, string]>) {
          const c = d.entities[entityId];
          if (c?.kind !== 'character') continue;
          const clip = id === who ? 'clip.talking' : 'clip.idle_breathing';
          if (c.pose.clipId !== clip) c.pose.clipId = clip;
        }
      });
    };
    // Each line on the speaker's close-up; the last one carries the scene's choices (asked on the wide), if any.
    const choices = scene.choices?.length ? scene.choices.map((c) => ({ id: c.id, label: c.label })) : null;
    let picked: string | null = null;
    for (const [i, line] of scene.lines.entries()) {
      const asks = !!choices && i === scene.lines.length - 1;
      spoke.set(line.who, performance.now());
      const camera = asks || line.who === 'him' ? set.wide : set.closeUps[line.who] ?? set.wide;
      holdCamera(camera.id, set.wide.id);
      talking(line.who);
      const id = await new Promise<string>((resolve) => {
        game.set({ dialog: { speaker: nameOf(line.who), text: line.text, choices: asks ? choices! : [{ id: 'next', label: '…' }], onPick: (c) => resolve(c) } });
      });
      if (asks) picked = id;
    }
    talking(null);
    if (choices && !scene.lines.length) {
      holdCamera(set.wide.id, set.wide.id);
      picked = await new Promise<string>((resolve) => {
        game.set({ dialog: { speaker: nameOf('him'), text: '…', choices, onPick: (id) => resolve(id) } });
      });
    }
    game.set({ dialog: null });
    await resumeRoam(back);
    return picked;
  } catch (error) {
    console.error('talk scene', error);
    game.set({ dialog: null });
    await resumeRoam(back);
    return null;
  } finally {
    playing = false;
  }
}

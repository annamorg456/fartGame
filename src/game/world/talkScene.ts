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

let playing = false;

/** A talk scene is playing (the director waits). */
export const talkRunning = (): boolean => playing;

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
    for (const line of scene.lines) {
      const camera = line.who === 'him' ? set.wide : set.closeUps[line.who] ?? set.wide;
      holdCamera(camera.id, set.wide.id);
      talking(line.who);
      await new Promise<void>((resolve) => {
        game.set({ dialog: { speaker: nameOf(line.who), text: line.text, choices: [{ id: 'next', label: '…' }], onPick: () => resolve() } });
      });
    }
    talking(null);
    let picked: string | null = null;
    if (scene.choices?.length) {
      const last = scene.lines[scene.lines.length - 1];
      holdCamera(set.wide.id, set.wide.id);
      picked = await new Promise<string>((resolve) => {
        game.set({
          dialog: {
            speaker: last ? nameOf(last.who) : nameOf('him'), text: last?.text ?? '…',
            choices: scene.choices!.map((c) => ({ id: c.id, label: c.label })), onPick: (id) => resolve(id),
          },
        });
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

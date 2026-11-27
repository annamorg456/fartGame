// The Sniff cut scene's flow (docs/GAME_PLAN.md §4.1): F within the prompt's seconds plays it (scene/sniffScene.ts);
// when it ends his meter has risen a little and her mood more, and when she has the gas and the mood she asks "want
// more?": yes starts the floor face-sit session, no (or no gas) is back to free roam where the cut scene left him.
import { SNIFF_MOOD, sniffGain, wantsMore } from '../core/farts.ts';
import { COOK_CLIP } from '../data/activities.ts';
import { kitReady, resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { filmEnded, loadScene, playFilm } from './scenes.ts';
import { startSession } from './sessionFlow.ts';
import { game } from './store.ts';

let running: { endAt: { x: number; z: number; yaw: number }; started: number } | null = null;

const WANT_MORE = [
  'Mm. You liked that, didn\'t you? Want more?',
  'Again? I think I have more where that came from. Want more?',
  'You keep sniffing like that and I\'ll have to sit on you. Want more?',
];

export async function startSniff(): Promise<void> {
  const w = roamWorld();
  const save = game.get().save;
  if (!w || !save) return;
  try {
    const { kit, registry } = await kitReady();
    const p = w.player;
    const enjoy = save.meter + sniffGain(save.girls.sophie, save.tolerance) < 55;
    const scene = kit.buildSniffScene({
      him: save.him, dress: save.dress, preset: 'day', activity: w.sophie.activity,
      himAt: { x: p.x, z: p.z, yaw: (p.yaw * 180) / Math.PI }, enjoy, seed: Math.floor(save.time * 7 + save.stats.sniffs),
      hasCookClip: !!registry.get(COOK_CLIP),
    });
    w.sophie.hold();
    game.set({ phase: 'cutscene', prompt: null, carrying: game.get().carrying });
    loadScene(scene.doc);
    playFilm(scene.opening.id);
    running = { endAt: scene.endAt, started: performance.now() };
  } catch (error) {
    console.error(error);
    game.set({ error: error instanceof Error ? error.message : String(error) });
  }
}

/** One frame of the cut scene (the world driver): its end. */
export function cutsceneFrame(): void {
  if (!running || performance.now() - running.started < 1500 || !filmEnded()) return;
  const endAt = running.endAt;
  running = null;
  afterSniff(endAt);
}

function afterSniff(endAt: { x: number; z: number; yaw: number }): void {
  game.patchSave((s) => ({
    ...s,
    meter: Math.min(99, s.meter + sniffGain(s.girls.sophie, s.tolerance)),
    girls: { ...s.girls, sophie: { ...s.girls.sophie, mood: Math.min(100, s.girls.sophie.mood + SNIFF_MOOD) } },
    stats: { ...s.stats, sniffs: s.stats.sniffs + 1 },
  }));
  const save = game.get().save;
  if (!save || !wantsMore(save.girls.sophie)) {
    game.toast('She gives you a smirk.');
    void resumeRoam(endAt);
    return;
  }
  game.set({
    dialog: {
      speaker: 'Sophie',
      text: WANT_MORE[save.stats.sniffs % WANT_MORE.length]!,
      choices: [{ id: 'yes', label: 'Yes. Lie me down.' }, { id: 'no', label: 'Not now.' }],
      onPick: (id) => {
        if (id === 'yes') void startSession();
        else void resumeRoam(endAt);
      },
    },
  });
}

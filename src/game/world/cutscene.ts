// The Sniff cut scene's flow (docs/GAME_PLAN.md §4.1): F within the prompt's seconds plays it for the girl who farted
// (scene/sniffScene.ts, staged where she is); when it ends his meter has risen a little and her mood more, and when she
// has the gas and the mood she asks "want more?": yes starts a session with her, no (or no gas) is back to free roam
// where the cut scene left him.
import type { FartGirlId } from '../core/contracts.ts';
import { SNIFF_MOOD, sniffGain, wantsMore } from '../core/farts.ts';
import { withGirl } from '../core/gas.ts';
import type { ActivitySpot } from '../data/activities.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { kitReady, presetNow, resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { filmEnded, loadScene, playFilm } from './scenes.ts';
import { setSceneFocus } from './houseLights.ts';
import { startSession } from './sessionFlow.ts';
import { game } from './store.ts';

let running: { endAt: { x: number; z: number; yaw: number }; started: number; girl: FartGirlId } | null = null;

const WANT_MORE = [
  'Mm. You liked that, didn\'t you? Want more?',
  'Again? I think I have more where that came from. Want more?',
  'You keep sniffing like that and I\'ll have to sit on you. Want more?',
];

/**
 * The side of her (+1 her right, −1 her left) where the cameras and he have room: the side whose floor two metres off
 * (standing) or beside her chair is walkable.
 */
function openSide(w: NonNullable<ReturnType<typeof roamWorld>>, spot: ActivitySpot, angle = 0): 1 | -1 {
  const yaw = ((spot.stand.yaw - angle) * Math.PI) / 180;
  const right = { x: -Math.cos(yaw), z: Math.sin(yaw) };
  const back = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
  const [x, , z] = spot.stand.at;
  const far = spot.seat ? 0.62 : 2.0;
  const score = (side: 1 | -1): number => {
    let n = 0;
    for (const k of [0.6, 1, 1.4]) {
      const px = x + right.x * side * far * k + back.x * (spot.seat ? 0 : 0.9);
      const pz = z + right.z * side * far * k + back.z * (spot.seat ? 0 : 0.9);
      if (!w.nav || w.nav.walkable(px, pz)) n++;
    }
    return n;
  };
  return score(-1) > score(1) ? -1 : 1;
}

/**
 * Standing stagings: how far round her (degrees) he kneels so that his knees, his feet behind them and his way in are
 * all on open floor (straight behind her when there is room). The nav grid keeps a body's radius from furniture.
 */
function kneelAngle(w: NonNullable<ReturnType<typeof roamWorld>>, spot: ActivitySpot): number {
  if (spot.seat || !w.nav) return 0;
  const [x, , z] = spot.stand.at;
  for (const a of [0, 30, -30, 55, -55, 80, -80, 105, -105]) {
    const yaw = ((spot.stand.yaw - a) * Math.PI) / 180;
    const back = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
    if ([0.55, 0.9, 1.0].every((d) => w.nav!.walkable(x + back.x * d, z + back.z * d))) return a;
  }
  return 0;
}

/** The cut scene is playing (the director waits). */
export const sniffRunning = (): boolean => running !== null;

export async function startSniff(): Promise<void> {
  const w = roamWorld();
  const save = game.get().save;
  const last = w?.day.lastFart;
  if (!w || !save || !last) return;
  const girl = w.household.get(last.girl);
  if (!girl.present || !girl.spot) return;
  try {
    const { kit, registry } = await kitReady();
    const p = w.player;
    const enjoy = save.meter + sniffGain(save.girls[last.girl], save.tolerance) < 55;
    const spot = girl.spot;
    const upper = spot.upper && registry.get(spot.upper) ? spot.upper : spot.upperFallback && registry.get(spot.upperFallback) ? spot.upperFallback : null;
    const others = w.household.present().filter((g) => g.id !== last.girl && g.spot).map((g) => ({ id: g.id, spot: g.spot! }));
    const angle = kneelAngle(w, spot);
    const scene = kit.buildSniffScene({
      him: save.him, dress: save.dress, preset: presetNow(), girl: last.girl, spot, upper, side: openSide(w, spot, angle), angle, others,
      himAt: { x: p.x, z: p.z, yaw: (p.yaw * 180) / Math.PI }, enjoy, seed: Math.floor(save.time * 7 + save.stats.sniffs),
    });
    for (const g of w.household.present()) g.hold();
    game.set({ phase: 'cutscene', prompt: null, carrying: game.get().carrying });
    setSceneFocus({ x: spot.stand.at[0], z: spot.stand.at[2] });
    loadScene(scene.doc);
    playFilm(scene.opening.id);
    running = { endAt: scene.endAt, started: performance.now(), girl: last.girl };
  } catch (error) {
    // A scene the kit could not build: free roam goes on (logged, never a dead end on screen).
    console.error('sniff scene', error);
    running = null;
    game.toast('She shrugs it off.');
    void resumeRoam({ x: w.player.x, z: w.player.z, yaw: (w.player.yaw * 180) / Math.PI });
  }
}

/** One frame of the cut scene (the world driver): its end. */
export function cutsceneFrame(): void {
  if (!running || performance.now() - running.started < 1500 || !filmEnded()) return;
  const { endAt, girl } = running;
  running = null;
  afterSniff(endAt, girl);
}

function afterSniff(endAt: { x: number; z: number; yaw: number }, girl: FartGirlId): void {
  game.patchSave((s) => ({
    ...withGirl(s, girl, (g) => ({ ...g, mood: Math.min(100, g.mood + SNIFF_MOOD) })),
    meter: Math.min(99, s.meter + sniffGain(s.girls[girl], s.tolerance)),
    stats: { ...s.stats, sniffs: s.stats.sniffs + 1 },
  }));
  const save = game.get().save;
  if (!save || !wantsMore(save.girls[girl])) {
    game.toast('She gives you a smirk.');
    void resumeRoam(endAt);
    return;
  }
  game.set({
    dialog: {
      speaker: GIRL_LOOKS[girl].name,
      text: WANT_MORE[save.stats.sniffs % WANT_MORE.length]!,
      choices: [{ id: 'yes', label: 'Yes. Lie me down.' }, { id: 'no', label: 'Not now.' }],
      onPick: (id) => {
        if (id === 'yes') void startSession({ situation: 'want_more', position: 'floor_facesit', girls: [girl] });
        else void resumeRoam(endAt);
      },
    },
  });
}

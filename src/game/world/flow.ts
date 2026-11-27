// The game's flow (docs/GAME_PLAN.md §3, §4): boot, the creator or Continue, the house loaded behind the loading
// screen, free roam; back to free roam after a cut scene or a session (the house document rebuilt with everyone where
// they are now, the same characters and room pieces, so nothing reloads).
import { playback } from '../../app/playback.ts';
import { useAssets } from '../../app/assets.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import { withSceneLoading } from '../../viewport/loading/sceneLoading.ts';
import { advance, restock } from '../core/gas.ts';
import type { ActivityId } from '../core/schedule.ts';
import type { SaveState } from '../core/types.ts';
import { STAGING } from '../data/activities.ts';
import { HIM_START, SOPHIE_START } from '../data/house.ts';
import { type GameKit, loadKit } from '../kit/loadKit.ts';
import { Day } from './day.ts';
import { GameCamera } from './gameCamera.ts';
import { houseNav } from './houseNav.ts';
import { IDLE_CLIP, Player } from './player.ts';
import { roamWorld, setRoamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { loadScene, stopFilm } from './scenes.ts';
import { Sophie } from './sophie.ts';
import { game } from './store.ts';

const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;

/** The asset registry once it has loaded. */
export function registryReady(): Promise<AssetRegistry> {
  const now = useAssets.getState();
  if (now.registry) return Promise.resolve(now.registry);
  if (now.error) return Promise.reject(new Error(now.error));
  return new Promise((resolve, reject) => {
    const off = useAssets.subscribe((s) => {
      if (s.registry) {
        off();
        resolve(s.registry);
      } else if (s.error) {
        off();
        reject(new Error(s.error));
      }
    });
  });
}

export async function kitReady(): Promise<{ kit: GameKit; registry: AssetRegistry }> {
  const registry = await registryReady();
  return { kit: await loadKit(registry), registry };
}

function fail(error: unknown): void {
  console.error(error);
  game.set({ error: error instanceof Error ? error.message : String(error) });
}

/** Loads the house for the save and starts free roam (a new game or Continue). */
export async function enterRoam(start: SaveState): Promise<void> {
  const save = restock(start);
  game.set({ phase: 'loading', save, prompt: null, dialog: null, carrying: null, fridgeOpen: false });
  try {
    const { kit, registry } = await kitReady();
    const doc = kit.buildHouseDoc({
      him: save.him, dress: save.dress, preset: 'day',
      himAt: { at: HIM_START.at, yaw: HIM_START.yaw, clipId: IDLE_CLIP },
      sophieAt: { at: SOPHIE_START.at, yaw: SOPHIE_START.yaw, clipId: 'clip.idle_breathing' },
    });
    await withSceneLoading('Getting the house ready', () => loadScene(doc));
    stopFilm();
    const player = new Player(HIM_START.at[0], HIM_START.at[2], rad(HIM_START.yaw));
    const nav = houseNav(doc, registry);
    const sophie = new Sophie(SOPHIE_START.at[0], SOPHIE_START.at[2], SOPHIE_START.yaw, 'cook', save.time + 30, save.seed);
    const ctx = () => ({ time: game.get().save?.time ?? 0, nav, registry });
    sophie.settle(ctx());
    const day = new Day(sophie, ctx, save.seed);
    setRoamWorld({
      player, camera: new GameCamera(rad(HIM_START.yaw)), nav, registry, sophie, day, ctx, tick: [(dt) => day.tick(dt)],
      bodies: () => [{ x: sophie.x, z: sophie.z, radius: 0.42, height: 1.8 }],
    });
    playback.play();
    game.set({ phase: 'roam', camMode: 'third' });
    void writeSlot(save);
  } catch (error) {
    fail(error);
  }
}

/**
 * Back to free roam after a cut scene or a session: the house again with him at `himAt` (degrees) and Sophie in her
 * activity (or `activity`, settled at once), the clock where it was.
 */
export async function resumeRoam(himAt: { x: number; z: number; yaw: number }, activity?: ActivityId): Promise<void> {
  const w = roamWorld();
  const save = game.get().save;
  if (!w || !save) return;
  try {
    const { kit } = await kitReady();
    if (activity) w.sophie.place(activity, save.time + 40);
    const s = w.sophie;
    const doc = kit.buildHouseDoc({
      him: save.him, dress: save.dress, preset: 'day',
      himAt: { at: [himAt.x, 0, himAt.z], yaw: himAt.yaw, clipId: IDLE_CLIP },
      sophieAt: { at: [s.x, 0, s.z], yaw: deg(s.yaw), clipId: 'clip.idle_breathing' },
    });
    loadScene(doc);
    stopFilm();
    w.player.x = himAt.x;
    w.player.z = himAt.z;
    w.player.yaw = rad(himAt.yaw);
    w.player.clip = IDLE_CLIP;
    w.camera.yaw = rad(himAt.yaw);
    w.camera.mode = 'third';
    w.sophie.resume(w.ctx());
    playback.play();
    game.set({ phase: 'roam', camMode: 'third', prompt: null });
    void writeSlot(save);
  } catch (error) {
    fail(error);
  }
}

/** Skips game time (dev, the smoke check): digestion, regen, the meter's drain. */
export function skipMinutes(minutes: number): void {
  game.patchSave((s) => advance(s, minutes));
}

export { STAGING };

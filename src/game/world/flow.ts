// The game's flow (docs/GAME_PLAN.md §3, §4): boot, a new game or Continue, loading the house into the viewport
// behind the loading screen, free roam. Later steps add the cut scenes and the sessions.
import { playback } from '../../app/playback.ts';
import { useAssets } from '../../app/assets.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import { docs } from '../../document/store.ts';
import { withSceneLoading } from '../../viewport/loading/sceneLoading.ts';
import type { SaveState } from '../core/types.ts';
import { HIM_START, SOPHIE_START } from '../data/house.ts';
import { loadKit } from '../kit/loadKit.ts';
import { resetCollide } from './collide.ts';
import { GameCamera } from './gameCamera.ts';
import { houseNav } from './houseNav.ts';
import { IDLE_CLIP, Player } from './player.ts';
import { setRoamWorld } from './roam.ts';
import { Day } from './day.ts';
import { Sophie } from './sophie.ts';
import { game } from './store.ts';

const rad = (deg: number): number => (deg * Math.PI) / 180;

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

/** Loads the house for the save and starts free roam. */
export async function enterRoam(save: SaveState): Promise<void> {
  game.set({ phase: 'loading', save, prompt: null, dialog: null });
  try {
    const registry = await registryReady();
    const kit = await loadKit(registry);
    const doc = kit.buildHouseDoc({
      him: save.him, dress: save.dress, preset: 'day',
      himAt: { at: HIM_START.at, yaw: HIM_START.yaw, clipId: IDLE_CLIP },
      sophieAt: { at: SOPHIE_START.at, yaw: SOPHIE_START.yaw, clipId: 'clip.idle_breathing' },
    });
    playback.pause();
    await withSceneLoading('Getting the house ready', () => {
      docs.load(doc);
      playback.seek(0);
    });
    resetCollide();
    const player = new Player(HIM_START.at[0], HIM_START.at[2], rad(HIM_START.yaw));
    const nav = houseNav(doc, registry);
    const sophie = new Sophie(SOPHIE_START.at[0], SOPHIE_START.at[2], SOPHIE_START.yaw, 'cook', save.time + 30, save.seed);
    const ctx = () => ({ time: game.get().save?.time ?? 0, nav, registry });
    sophie.settle(ctx());
    const day = new Day(sophie, ctx, save.seed);
    setRoamWorld({
      player, camera: new GameCamera(rad(HIM_START.yaw)), nav, registry, sophie, day, tick: [(dt) => day.tick(dt)],
      bodies: () => [{ x: sophie.x, z: sophie.z, radius: 0.42, height: 1.8 }],
    });
    playback.play();
    game.set({ phase: 'roam', camMode: 'third' });
  } catch (error) {
    console.error(error);
    game.set({ error: error instanceof Error ? error.message : String(error) });
  }
}

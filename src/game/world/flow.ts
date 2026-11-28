// The game's flow (docs/GAME_PLAN.md §3, §4): boot, the creator or Continue, the house loaded behind the loading
// screen, free roam; back to free roam after a cut scene or a session (the house document rebuilt with everyone where
// they are now, the same characters and room pieces, so nothing reloads). The lights follow the time of day.
import { playback } from '../../app/playback.ts';
import { useAssets } from '../../app/assets.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import { withSceneLoading } from '../../viewport/loading/sceneLoading.ts';
import { timeOfDay } from '../core/clock.ts';
import type { ActivityId, GirlId } from '../core/contracts.ts';
import { advance, restock } from '../core/gas.ts';
import type { SaveState } from '../core/types.ts';
import { HIM_START } from '../data/house.ts';
import { GIRL_ENTITY } from '../data/cast.ts';
import { rand } from '../core/random.ts';
import { silentCloud } from '../session/fartWriter.ts';
import { type GameKit, loadKit } from '../kit/loadKit.ts';
import { Day } from './day.ts';
import { GameCamera } from './gameCamera.ts';
import type { Girl } from './girl.ts';
import { Household } from './household.ts';
import { HouseLights, setSceneFocus } from './houseLights.ts';
import { houseNav } from './houseNav.ts';
import { PERIOD_LOOKS } from './lightPlan.ts';
import { gameQuality } from './quality.ts';
import { IDLE_CLIP, Player } from './player.ts';
import { roamWorld, setRoamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { loadScene, stopFilm } from './scenes.ts';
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

/** The lighting preset of the save's time of day (every document the game builds uses it: its lights carry over). */
export function presetNow(): 'day' | 'golden' | 'night' {
  const save = game.get().save;
  return PERIOD_LOOKS[timeOfDay(save?.time ?? 480)].presetId;
}

/** Where every girl in the house stands now (the house document's placements). */
function girlPlacements(girls: Iterable<Girl>): Partial<Record<GirlId, { at: [number, number, number]; yaw: number; clipId: string }>> {
  const out: Partial<Record<GirlId, { at: [number, number, number]; yaw: number; clipId: string }>> = {};
  for (const g of girls) if (g.present) out[g.id] = { at: [g.x, 0, g.z], yaw: deg(g.yaw), clipId: 'clip.idle_breathing' };
  return out;
}

/** Loads the house for the save and starts free roam (a new game or Continue). */
export async function enterRoam(start: SaveState): Promise<void> {
  const save = restock(start);
  game.set({ phase: 'loading', save, prompt: null, dialog: null, carrying: null, fridgeOpen: false });
  try {
    const { kit, registry } = await kitReady();
    const player = new Player(HIM_START.at[0], HIM_START.at[2], rad(HIM_START.yaw));
    // The girls' first activities need the nav grid, which needs the furniture: a house without girls first.
    const probe = kit.buildHouseDoc({ him: save.him, dress: save.dress, preset: presetNow(), himAt: { ...HIM_START, clipId: IDLE_CLIP } });
    const nav = houseNav(probe, registry);
    const household = new Household({
      time: () => game.get().save?.time ?? 0, sceneT: () => playback.get().time, nav, registry, him: () => ({ x: player.x, z: player.z }),
    }, save.seed);
    household.settleAll(save.time);
    const doc = kit.buildHouseDoc({
      him: save.him, dress: save.dress, preset: presetNow(), himAt: { ...HIM_START, clipId: IDLE_CLIP }, girlsAt: girlPlacements(household.girls.values()),
    });
    // Lane LB: a tiny cloud early on, so the particle shader compiles at the start (the first fart of a page used to stall
    // the frames for seconds). From a girl who is out (hidden outside the front door, never the sister): on him it played
    // right after the loading screen and read as his fart (only the girls fart).
    const away = [...household.girls.values()].find((g) => !g.present && g.id !== 'chiara');
    if (away) silentCloud(doc, GIRL_ENTITY[away.id], 0.25, rand(save.seed), 0.05);
    await withSceneLoading('Getting the house ready', () => loadScene(doc));
    stopFilm();
    // Their activity poses (seats, layers) go into the loaded document.
    household.settleAll(save.time, (g) => !g.present || g.settle(household.world(), g.activity, g.until));
    const lights = new HouseLights(registry);
    // The settings' quality (Low: one window fill fewer) from the first frame.
    lights.setQuality(gameQuality());
    const day = new Day(household, save.seed);
    setRoamWorld({
      player, camera: new GameCamera(rad(HIM_START.yaw)), nav, registry, household, sophie: household.get('sophie'), day, lights,
      ctx: () => household.world(), tick: [(dt) => day.tick(dt)],
      bodies: () => household.present().map((g) => ({ id: GIRL_ENTITY[g.id], x: g.x, z: g.z, radius: 0.42, height: 1.8 })),
    });
    playback.play();
    game.set({ phase: 'roam', camMode: 'third' });
    void writeSlot(save);
  } catch (error) {
    fail(error);
  }
}

/**
 * Back to free roam after a cut scene or a session: the house again with him at `himAt` (degrees), every girl in her
 * activity (`place`: girls put straight into one, settled at once), the clock where it was.
 */
export async function resumeRoam(himAt: { x: number; z: number; yaw: number }, activity?: ActivityId, place: Partial<Record<GirlId, ActivityId>> = {}): Promise<void> {
  const w = roamWorld();
  const save = game.get().save;
  if (!w || !save) return;
  try {
    const { kit } = await kitReady();
    const placed: Partial<Record<GirlId, ActivityId>> = { ...(activity ? { sophie: activity } : {}), ...place };
    const world = w.household.world();
    for (const [id, a] of Object.entries(placed) as Array<[GirlId, ActivityId]>) {
      const g = w.household.get(id);
      if (g.present) g.settle(world, a, save.time + 40);
    }
    const doc = kit.buildHouseDoc({
      him: save.him, dress: save.dress, preset: presetNow(),
      himAt: { at: [himAt.x, 0, himAt.z], yaw: himAt.yaw, clipId: IDLE_CLIP }, girlsAt: girlPlacements(w.household.girls.values()),
    });
    loadScene(doc);
    stopFilm();
    setSceneFocus(null);
    w.lights.reset();
    w.player.x = himAt.x;
    w.player.z = himAt.z;
    w.player.yaw = rad(himAt.yaw);
    w.player.clip = IDLE_CLIP;
    w.camera.resetLook(rad(himAt.yaw));
    for (const g of w.household.present()) g.resume(w.household.world());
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

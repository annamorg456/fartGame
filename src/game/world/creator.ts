// The creator's live preview (docs/GAME_PLAN.md §3): the house loads behind the creator with him standing in the
// living room facing the camera; every pick changes his entity at once (body, face and hair apply in the same frame,
// garments swap in when loaded).
import type { PerspectiveCamera } from 'three';
import { playback } from '../../app/playback.ts';
import { SOPHIE_START } from '../data/house.ts';
import { HIM_ID } from '../data/cast.ts';
import { SHIPPED_PRESETS } from '../../data/characters/index.ts';
import { hisFields } from '../data/hisLook.ts';
import type { CreatorResult } from '../ui/Creator.tsx';
import { editDoc } from './docEdit.ts';
import { kitReady } from './flow.ts';
import { loadScene, stopFilm } from './scenes.ts';
import { game } from './store.ts';

/** Where he stands in the preview (facing west, the room behind the camera). */
const SPOT = { at: [-3.05, 0, 3.75] as [number, number, number], yaw: -90 };

export async function startCreator(initial: CreatorResult): Promise<void> {
  game.set({ phase: 'creator', error: null });
  try {
    const { kit } = await kitReady();
    const doc = kit.buildHouseDoc({
      him: initial.him, dress: initial.dress, preset: 'day',
      himAt: { at: SPOT.at, yaw: SPOT.yaw, clipId: 'clip.idle_breathing' },
      sophieAt: { at: SOPHIE_START.at, yaw: SOPHIE_START.yaw, clipId: 'clip.idle_breathing' },
    });
    loadScene(doc);
    stopFilm();
    playback.play();
  } catch (error) {
    console.error(error);
    game.set({ error: error instanceof Error ? error.message : String(error) });
  }
}

export function updateCreator(r: CreatorResult): void {
  const fields = hisFields(r.him, r.dress, 'roam', (id) => SHIPPED_PRESETS.find((x) => x.id === id));
  editDoc((d) => {
    const c = d.entities[HIM_ID];
    if (c?.kind !== 'character') return;
    c.body = fields.body;
    c.head = fields.head;
    c.hair = fields.hair;
    c.underlayer = fields.underlayer;
    c.outfit = fields.outfit;
    c.name = r.him.name || 'You';
  });
}

/** The preview camera: in front of him, a slow sway. */
export function creatorFrame(cam: PerspectiveCamera): void {
  const t = performance.now() / 1000;
  const a = Math.sin(t * 0.35) * 0.35;
  const dist = 2.0;
  cam.position.set(SPOT.at[0] - Math.cos(a) * dist, 1.2, SPOT.at[2] + Math.sin(a) * dist);
  cam.lookAt(SPOT.at[0], 0.95, SPOT.at[2]);
  if (cam.fov !== 55) {
    cam.fov = 55;
    cam.updateProjectionMatrix();
  }
  cam.updateMatrixWorld();
}

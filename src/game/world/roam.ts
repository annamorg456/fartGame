// Free roam's frame (docs/GAME_PLAN.md §4.1): mouse look, V for POV, WASD for him (moved on his root every frame,
// his clip written to the document when it changes; he does not walk through the girls), the camera, then the rest of
// the world (the girls, the prompts) and the lights (world/houseLights.ts) for the time of day and the camera's room.
import type { PerspectiveCamera } from 'three';
import { Vector3 } from 'three';
import type { AssetRegistry } from '../../assets/registry.ts';
import { rootOf } from '../../viewport/objects.ts';
import { characterRuntimes } from '../../viewport/views/characterRuntimes.ts';
import type { NavGrid } from '../core/nav.ts';
import { povAllowed } from '../core/dress.ts';
import { HIM_ID } from '../data/cast.ts';
import { clearDistance } from './collide.ts';
import { currentDoc, setPose } from './docEdit.ts';
import type { Body, GameCamera } from './gameCamera.ts';
import { input } from './input.ts';
import type { Player } from './player.ts';
import type { Day } from './day.ts';
import type { Girl, GirlWorld } from './girl.ts';
import type { Household } from './household.ts';
import type { HouseLights } from './houseLights.ts';
import { game } from './store.ts';
import { timeOfDay } from '../core/clock.ts';
import { periodFrame } from './dayEnd.ts';
import { playSettings } from './playSettings.ts';
import { bridge } from './bridge.ts';

export interface RoamWorld {
  player: Player;
  camera: GameCamera;
  nav: NavGrid | null;
  registry: AssetRegistry;
  /** Every girl (the ones in the house and the ones out). */
  household: Household;
  /** Sophie's Girl (S1's field: screens call `sophie.eat(ctx(), ...)`). */
  sophie: Girl;
  day: Day;
  lights: HouseLights;
  /** A girl's view of the world this frame (the clock, the nav grid, the registry, the bodies, the spots). */
  ctx: () => GirlWorld;
  /** Extra per-frame work (Sophie, prompts), after him and before the camera. */
  tick: Array<(dt: number) => void>;
  /** Other bodies the camera keeps out of. */
  bodies: () => Body[];
}

let world: RoamWorld | null = null;
const eye = new Vector3();
/** The house's room floors for the camera, by room asset. */
let rooms: { assetId: string; rects: Array<readonly number[]> } | null = null;

function roomRects(w: RoamWorld, assetId: string | undefined): Array<readonly number[]> | null {
  if (!assetId) return null;
  if (rooms?.assetId !== assetId) rooms = { assetId, rects: (w.registry.get(assetId)?.room?.cells ?? []).map((c) => c.rect) };
  return rooms.rects.length ? rooms.rects : null;
}
/** The girls hidden because the lens is inside them or they block the view of him (shown again as soon as they do not, or
 * when free roam stops). */
const hiddenAtLens = new Set<string>();

function hideAtLens(ids: readonly string[]): void {
  for (const id of [...hiddenAtLens]) {
    if (ids.includes(id)) continue;
    const root = rootOf(id);
    if (root) root.visible = true;
    hiddenAtLens.delete(id);
  }
  for (const id of ids) {
    const root = rootOf(id);
    if (!root || !root.visible) continue;
    root.visible = false;
    hiddenAtLens.add(id);
  }
}

/** Shows every girl hidden at the lens (free roam stopped: a cut scene, a session, a talk scene). */
export function releaseLensHides(): void {
  if (hiddenAtLens.size) hideAtLens([]);
}

export function setRoamWorld(w: RoamWorld | null): void {
  world = w;
  bridge.set({ home: () => world?.household.present().map((g) => g.id) ?? [] });
}

export function roamWorld(): RoamWorld | null {
  return world;
}

const deg = (rad: number): number => (rad * 180) / Math.PI;

/** The clip's walking pace in m/s at playback speed 1 (manifest `clip.speed`), for his body. */
function paceOf(registry: AssetRegistry, clipId: string, sex: 'male' | 'female'): number {
  return registry.get(clipId)?.clip?.speed?.[sex] ?? 1.2;
}

export function roamFrame(cam: PerspectiveCamera, rawDt: number): void {
  const w = world;
  if (!w || game.get().phase !== 'roam' || game.get().dialog || game.get().fridgeOpen) return;
  const dt = Math.min(rawDt, 0.1);
  const mouse = input.mouse();
  const look = playSettings();
  w.camera.turn(mouse.dx * look.mouse, mouse.dy * look.mouse, look.invertY);
  const save = game.get().save;
  if (input.take('KeyV') && save) {
    if (w.camera.mode === 'third' && povAllowed(save.dress, 'roam')) w.camera.mode = 'pov';
    else w.camera.mode = 'third';
    game.set({ camMode: w.camera.mode });
  }
  const forward = (input.isHeld('KeyW') || input.isHeld('ArrowUp') ? 1 : 0) - (input.isHeld('KeyS') || input.isHeld('ArrowDown') ? 1 : 0);
  const right = (input.isHeld('KeyD') || input.isHeld('ArrowRight') ? 1 : 0) - (input.isHeld('KeyA') || input.isHeld('ArrowLeft') ? 1 : 0);
  const sneak = input.isHeld('ShiftLeft') || input.isHeld('ShiftRight');
  const p = w.player;
  const others = w.household.present().map((g) => ({ x: g.x, z: g.z }));
  const changed = p.update(dt, { forward, right, sneak, camYaw: w.camera.yaw }, w.nav, (clip) => paceOf(w.registry, clip, 'male'), w.camera.mode === 'pov', others);
  if (changed) setPose(HIM_ID, p.clip, [p.x, 0, p.z], deg(p.yaw), { speed: p.rate });
  const root = rootOf(HIM_ID);
  if (root) {
    root.position.set(p.x, 0, p.z);
    root.rotation.set(0, p.yaw, 0);
    root.visible = w.camera.mode !== 'pov';
  }
  for (const t of w.tick) t(dt);
  const runtime = characterRuntimes.get(HIM_ID);
  const doc = currentDoc();
  w.camera.apply(cam, dt, {
    x: p.x, z: p.z, moving: p.moving,
    eye: runtime ? runtime.eyePosition(eye) : null,
    collide: (from, to) => clearDistance(doc, w.registry, from, to),
    bodies: w.bodies(),
    rooms: roomRects(w, doc.room?.assetId),
  });
  hideAtLens(w.camera.blocking);
  if (save) {
    w.lights.frame(dt, timeOfDay(save.time), { x: cam.position.x, z: cam.position.z });
    periodFrame(save.time);
  }
}

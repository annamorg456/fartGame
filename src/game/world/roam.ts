// Free roam's frame (docs/GAME_PLAN.md §4.1): mouse look, V for POV, WASD for him (moved on his root every frame,
// his clip written to the document when it changes), the camera, then the rest of the world (Sophie, the prompts).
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
import type { Sophie, SophieCtx } from './sophie.ts';
import { game } from './store.ts';

export interface RoamWorld {
  player: Player;
  camera: GameCamera;
  nav: NavGrid | null;
  registry: AssetRegistry;
  sophie: Sophie;
  day: Day;
  /** Sophie's context (the clock, the nav grid, the registry). */
  ctx: () => SophieCtx;
  /** Extra per-frame work (Sophie, prompts), after him and before the camera. */
  tick: Array<(dt: number) => void>;
  /** Other bodies the camera keeps out of. */
  bodies: () => Body[];
}

let world: RoamWorld | null = null;
const eye = new Vector3();

export function setRoamWorld(w: RoamWorld | null): void {
  world = w;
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
  w.camera.turn(mouse.dx, mouse.dy);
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
  const changed = p.update(dt, { forward, right, sneak, camYaw: w.camera.yaw }, w.nav, (clip) => paceOf(w.registry, clip, 'male'), w.camera.mode === 'pov');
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
  });
}

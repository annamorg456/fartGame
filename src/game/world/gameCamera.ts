// The free-roam camera (docs/GAME_PLAN.md §10): third person behind him (orbited by the mouse, pulled in where a wall
// or a big piece of furniture is between him and the lens, never left inside a body: a girl the lens cannot get out
// of, one passing right behind him, is named in `inside` so the world hides her for that frame), or POV at his eyes
// (V) with a gentle head bob while walking. Writes the R3F default camera every frame.
import { type PerspectiveCamera, Vector3 } from 'three';
import { forwardOf, rightOf } from './player.ts';

export type CamMode = 'third' | 'pov';

/** How far the lens sits from the pivot over his shoulder (m), and the nearest it may come. */
const DIST = 2.3;
const MIN_DIST = 0.45;
/** Pivot: chest-high, a little to his right (the classic over-the-shoulder framing). */
const PIVOT_Y = 1.5;
const SHOULDER = 0.34;
/** How far the pivot keeps from a wall or a wardrobe beside him (m). */
const SIDE_GAP = 0.12;
/** A girl this close to the lens (m, floor distance), below her head, has the lens inside her. */
const INSIDE = 0.32;
const SENSITIVITY = 0.0026;

export interface Body {
  /** Her entity (hidden while the lens is inside her). */
  id?: string;
  x: number;
  z: number;
  /** Floor radius kept clear of the lens (m) and head height. */
  radius: number;
  height: number;
}

export interface CameraInputs {
  x: number;
  z: number;
  moving: boolean;
  /** His eye point (POV), from the runtime; null falls back to a fixed eye height. */
  eye: Vector3 | null;
  /** Clear distance from `from` toward `to` (m): walls and furniture. */
  collide: (from: Vector3, to: Vector3) => number;
  /** Bodies the lens must stay out of (the other characters). */
  bodies: readonly Body[];
}

export class GameCamera {
  mode: CamMode = 'third';
  /** Facing (rad, 0 = +Z) and pitch (rad; third person: up is the lens higher, looking down). */
  yaw: number;
  pitch = 0.22;
  povPitch = -0.08;
  private dist = DIST;
  private bobTime = 0;
  /** The bodies the lens is inside this frame (their ids). */
  inside: string[] = [];
  private readonly head = new Vector3();
  private readonly pivot = new Vector3();
  private readonly want = new Vector3();
  private readonly look = new Vector3();

  constructor(yaw: number) {
    this.yaw = yaw;
  }

  /** Mouse look (pixels since the last frame). */
  turn(dx: number, dy: number, invertY = false): void {
    this.yaw -= dx * SENSITIVITY;
    const y = (invertY ? -dy : dy) * SENSITIVITY;
    if (this.mode === 'third') this.pitch = Math.max(-0.3, Math.min(1.05, this.pitch + y));
    else this.povPitch = Math.max(-1.1, Math.min(1.0, this.povPitch - y));
  }

  apply(cam: PerspectiveCamera, dt: number, o: CameraInputs): void {
    if (cam.fov !== 60 || cam.near !== 0.05) {
      cam.fov = 60;
      cam.near = 0.05;
      cam.updateProjectionMatrix();
    }
    if (this.mode === 'pov') this.applyPov(cam, dt, o);
    else this.applyThird(cam, dt, o);
    cam.updateMatrixWorld();
    const lens = cam.position;
    this.inside = this.mode === 'pov' ? [] : o.bodies.filter((b) => b.id && lens.y < b.height && Math.hypot(lens.x - b.x, lens.z - b.z) < INSIDE).map((b) => b.id!);
  }

  private applyThird(cam: PerspectiveCamera, dt: number, o: CameraInputs): void {
    const r = rightOf(this.yaw);
    // Over his right shoulder, pulled in toward his head where a wall or a wardrobe is right beside him (a pivot inside
    // it would put the whole lens inside it).
    this.head.set(o.x, PIVOT_Y, o.z);
    this.want.set(o.x + r.x * (SHOULDER + SIDE_GAP), PIVOT_Y, o.z + r.z * (SHOULDER + SIDE_GAP));
    const side = Math.max(0, Math.min(SHOULDER, o.collide(this.head, this.want) - SIDE_GAP));
    this.pivot.set(o.x + r.x * side, PIVOT_Y, o.z + r.z * side);
    const f = forwardOf(this.yaw);
    const cp = Math.cos(this.pitch);
    const dir = new Vector3(-f.x * cp, Math.sin(this.pitch), -f.z * cp);
    this.want.copy(this.pivot).addScaledVector(dir, DIST);
    let clear = Math.min(DIST, o.collide(this.pivot, this.want) - 0.2);
    // Out of every body: pull in along the ray until the lens is clear of them.
    for (let d = clear; d > MIN_DIST; d -= 0.1) {
      const p = this.want.copy(this.pivot).addScaledVector(dir, d);
      if (!o.bodies.some((b) => p.y < b.height && Math.hypot(p.x - b.x, p.z - b.z) < b.radius)) break;
      clear = d - 0.1;
    }
    clear = Math.max(MIN_DIST, clear);
    // Pull in at once, ease back out.
    this.dist = clear < this.dist ? clear : Math.min(clear, this.dist + dt * 2.5);
    cam.position.copy(this.pivot).addScaledVector(dir, this.dist);
    this.look.copy(this.pivot).addScaledVector(new Vector3(f.x, 0, f.z), 0.6);
    this.look.y -= 0.12;
    cam.lookAt(this.look);
  }

  private applyPov(cam: PerspectiveCamera, dt: number, o: CameraInputs): void {
    this.bobTime = o.moving ? this.bobTime + dt : 0;
    const f = forwardOf(this.yaw);
    const r = rightOf(this.yaw);
    const step = this.bobTime * Math.PI * 2 * 1.7;
    const bobY = o.moving ? Math.abs(Math.sin(step)) * 0.028 - 0.014 : 0;
    const bobX = o.moving ? Math.sin(step * 0.5) * 0.012 : 0;
    const eye = o.eye ?? new Vector3(o.x, 1.62, o.z);
    // A little in front of his face, so the lens never sits inside his head.
    cam.position.set(eye.x + f.x * 0.12 + r.x * bobX, eye.y + bobY, eye.z + f.z * 0.12 + r.z * bobX);
    const cp = Math.cos(this.povPitch);
    this.look.set(cam.position.x + f.x * cp, cam.position.y + Math.sin(this.povPitch), cam.position.z + f.z * cp);
    cam.lookAt(this.look);
  }
}

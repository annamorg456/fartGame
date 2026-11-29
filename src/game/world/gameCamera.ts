// The free-roam camera (docs/GAME_PLAN.md §10): third person behind him (orbited by the mouse, pulled in where a wall
// or a big piece of furniture is between him and the lens, and in front of a girl walking between them; a girl the
// lens still cannot get clear of, one passing right behind him, is named in `blocking` so the world hides her for those
// frames), or POV at his eyes (V) with a gentle head bob while walking. Writes the R3F default camera every frame.
// W1 (the upstairs): the floor he stands on may be raised (`floorY`), and the lens never rises past the room's ceiling
// (`ceiling`), whatever the raycasts say (the stairwell is a hole in the entrance hall's ceiling).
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
/** A girl this close to the line from the lens to his chest (m, from her centre), below her head there, is in the way. */
const SIGHT = 0.28;
const CHEST_Y = 1.2;
/** How far inside his room's floor rect the lens keeps (m). */
const ROOM_MARGIN = 0.15;
/** How far under the ceiling the lens keeps (m). */
const CEILING_MARGIN = 0.18;
/** The two extra rays to the lens end this far to each side of it (m): a thin pole the middle ray slips past. */
const LENS_SIDE = 0.14;
const SENSITIVITY = 0.0026;

export interface Body {
  /** Her entity (hidden while the lens is inside her or she blocks the view of him). */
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
  /** The house's room floors ([x0, z0, x1, z1] each): the lens stays inside the one the pivot is in. */
  rooms?: ReadonlyArray<readonly number[]> | null;
  /** The height of the floor he stands on (m; 0 the ground floor). */
  floorY?: number;
  /** The rooms' ceiling height above that floor (m): the lens stays under it. Absent: no limit. */
  ceiling?: number;
  /**
   * True when the lens at `p` has a little room around it (no wall, piece of furniture or pole within a few cm): a lens
   * the room's edge stops right at a coat rack comes in front of it. Absent: not checked.
   */
  room?: (p: Vector3) => boolean;
}

/**
 * Whether a body stands in the line from `a` (his chest) to `b` (the lens): within `radius` of it, below her head there
 * (heights above `floor`).
 */
function inLine(body: Body, a: Vector3, b: Vector3, radius: number, floor = 0): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((body.x - a.x) * dx + (body.z - a.z) * dz) / len2));
  return a.y + (b.y - a.y) * t - floor < body.height && Math.hypot(a.x + dx * t - body.x, a.z + dz * t - body.z) < radius;
}

/**
 * How far along `dir` from `p` the lens stays inside the rect (by ROOM_MARGIN), or null when `p` is in no room. The
 * walls whatever the collision meshes say (seen: after the sessions and the night's light set the game room's south wall
 * was not hit and the lens went through it).
 */
function insideRoom(p: Vector3, dir: Vector3, rooms: ReadonlyArray<readonly number[]>): number | null {
  const rect = rooms.find((r) => p.x >= r[0]! && p.x <= r[2]! && p.z >= r[1]! && p.z <= r[3]!);
  if (!rect) return null;
  const [x0, z0, x1, z1] = rect as [number, number, number, number];
  let d = Infinity;
  if (dir.x > 1e-6) d = Math.min(d, (x1 - ROOM_MARGIN - p.x) / dir.x);
  else if (dir.x < -1e-6) d = Math.min(d, (x0 + ROOM_MARGIN - p.x) / dir.x);
  if (dir.z > 1e-6) d = Math.min(d, (z1 - ROOM_MARGIN - p.z) / dir.z);
  else if (dir.z < -1e-6) d = Math.min(d, (z0 + ROOM_MARGIN - p.z) / dir.z);
  return Math.max(0, d);
}

export class GameCamera {
  mode: CamMode = 'third';
  /** Facing (rad, 0 = +Z) and pitch (rad; third person: up is the lens higher, looking down). */
  yaw: number;
  pitch = 0.22;
  povPitch = -0.08;
  private dist = DIST;
  private bobTime = 0;
  /** The bodies the lens is inside of or that stand between it and him this frame (their ids): hidden by the world. */
  blocking: string[] = [];
  private readonly head = new Vector3();
  private readonly chest = new Vector3();
  private readonly pivot = new Vector3();
  private readonly want = new Vector3();
  private readonly look = new Vector3();
  private readonly side = new Vector3();

  constructor(yaw: number) {
    this.yaw = yaw;
  }

  /** Back to the standard look along `yaw` (free roam resumes after a scene). */
  resetLook(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0.22;
    this.povPitch = -0.08;
    this.mode = 'third';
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
    const floor = o.floorY ?? 0;
    this.blocking = this.mode === 'pov' ? [] : o.bodies
      .filter((b) => b.id && ((lens.y - floor < b.height && Math.hypot(lens.x - b.x, lens.z - b.z) < INSIDE) || inLine(b, this.chest, lens, SIGHT, floor)))
      .map((b) => b.id!);
  }

  private applyThird(cam: PerspectiveCamera, dt: number, o: CameraInputs): void {
    const r = rightOf(this.yaw);
    const floor = o.floorY ?? 0;
    // Over his right shoulder, pulled in toward his head where a wall or a wardrobe is right beside him (a pivot inside
    // it would put the whole lens inside it).
    this.head.set(o.x, floor + PIVOT_Y, o.z);
    this.want.set(o.x + r.x * (SHOULDER + SIDE_GAP), floor + PIVOT_Y, o.z + r.z * (SHOULDER + SIDE_GAP));
    const side = Math.max(0, Math.min(SHOULDER, o.collide(this.head, this.want) - SIDE_GAP));
    this.pivot.set(o.x + r.x * side, floor + PIVOT_Y, o.z + r.z * side);
    this.chest.set(this.pivot.x, floor + CHEST_Y, this.pivot.z);
    const f = forwardOf(this.yaw);
    const cp = Math.cos(this.pitch);
    const dir = new Vector3(-f.x * cp, Math.sin(this.pitch), -f.z * cp);
    this.want.copy(this.pivot).addScaledVector(dir, DIST);
    let clear = Math.min(DIST, o.collide(this.pivot, this.want) - 0.2);
    // The lens needs a little room, not just a line to it: two more rays fanned out to its sides (a coat rack's pole).
    for (const k of [-LENS_SIDE, LENS_SIDE]) {
      this.side.copy(this.want).add(this.look.set(r.x * k, 0, r.z * k));
      clear = Math.min(clear, o.collide(this.pivot, this.side) - 0.2);
    }
    const room = o.rooms ? insideRoom(this.pivot, dir, o.rooms) : null;
    if (room !== null) clear = Math.min(clear, room);
    // Under the ceiling (the stairwell's hole lets the raycasts through).
    if (o.ceiling !== undefined && dir.y > 1e-6) clear = Math.min(clear, Math.max(0, (floor + o.ceiling - CEILING_MARGIN - this.pivot.y) / dir.y));
    // Out of every body, in front of any girl between the lens and him, clear of what stands right at it: pull in along
    // the ray until it is.
    for (let d = clear; d > MIN_DIST; d -= 0.1) {
      const p = this.want.copy(this.pivot).addScaledVector(dir, d);
      const body = o.bodies.some((b) => (p.y - floor < b.height && Math.hypot(p.x - b.x, p.z - b.z) < b.radius) || inLine(b, this.chest, p, SIGHT, floor));
      if (!body && (!o.room || o.room(p))) break;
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
    const eye = o.eye ?? new Vector3(o.x, (o.floorY ?? 0) + 1.62, o.z);
    // A little in front of his face, so the lens never sits inside his head.
    cam.position.set(eye.x + f.x * 0.12 + r.x * bobX, eye.y + bobY, eye.z + f.z * 0.12 + r.z * bobX);
    const cp = Math.cos(this.povPitch);
    this.look.set(cam.position.x + f.x * cp, cam.position.y + Math.sin(this.povPitch), cam.position.z + f.z * cp);
    cam.lookAt(this.look);
  }
}

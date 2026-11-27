// Him in free roam (docs/GAME_PLAN.md §4.1): WASD relative to the camera, Shift to sneak, turning toward where he
// walks, sliding along walls and furniture (the nav grid). The walk clips are in place, so he moves at the clip's
// own pace (manifest `clip.speed`, times the playback speed): no gliding. Pure state plus three-free maths.
import type { NavGrid } from '../core/nav.ts';

export const IDLE_CLIP = 'clip.idle_breathing';
export const WALK_CLIP = 'clip.walk_happy';
export const SNEAK_CLIP = 'clip.walk_sneak';
/** He keeps this far (m, centre to centre) from a girl: he never walks through her. */
export const BODY_GAP = 0.5;
/** Playback speed of the walk loop (walk_happy at 1 is a brisk 1.7 m/s; indoors a little calmer). */
export const WALK_RATE = 0.85;
export const SNEAK_RATE = 1;

export interface MoveIntent {
  /** -1..1 along the camera's forward (W/S) and right (D/A). */
  forward: number;
  right: number;
  sneak: boolean;
  /** The camera's facing (rad; 0 looks along +Z, π/2 along +X). */
  camYaw: number;
}

/** Floor direction of a yaw (rad): 0 is +Z, π/2 is +X (three.js rotation about +Y). */
export const forwardOf = (yaw: number): { x: number; z: number } => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
/** The right of a yaw (looking along it with +Y up). */
export const rightOf = (yaw: number): { x: number; z: number } => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });

/** The shortest signed turn from a to b (rad, -π..π). */
export function turnDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class Player {
  x: number;
  z: number;
  /** Facing (rad). */
  yaw: number;
  clip = IDLE_CLIP;
  rate = 1;
  /** 0..1: how far into the walk (eases the start and the stop). */
  private pace = 0;
  private stillFor = 0;

  constructor(x: number, z: number, yaw: number) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
  }

  get moving(): boolean {
    return this.clip !== IDLE_CLIP;
  }

  /**
   * One frame. `speedOf(clip)` is the clip's pace in m/s at playback speed 1. Returns true when the clip (or its
   * speed) changed, so the caller writes the pose.
   */
  update(dt: number, intent: MoveIntent, nav: NavGrid | null, speedOf: (clipId: string) => number, faceCamera: boolean,
    others: ReadonlyArray<{ x: number; z: number }> = []): boolean {
    const f = forwardOf(intent.camYaw);
    const r = rightOf(intent.camYaw);
    let dx = f.x * intent.forward + r.x * intent.right;
    let dz = f.z * intent.forward + r.z * intent.right;
    const len = Math.hypot(dx, dz);
    const wants = len > 0.2;
    if (wants) {
      dx /= len;
      dz /= len;
    }
    if (faceCamera) this.yaw = intent.camYaw;
    else if (wants) {
      const target = Math.atan2(dx, dz);
      const d = turnDelta(this.yaw, target);
      const step = Math.min(Math.abs(d), 9 * dt);
      this.yaw += Math.sign(d) * step;
    }
    this.pace = wants ? Math.min(1, this.pace + dt / 0.25) : Math.max(0, this.pace - dt / 0.2);
    const clip = intent.sneak ? SNEAK_CLIP : WALK_CLIP;
    const rate = intent.sneak ? SNEAK_RATE : WALK_RATE;
    if (this.pace > 0) {
      const speed = speedOf(clip) * rate * this.pace;
      const mx = (wants ? dx : forwardOf(this.yaw).x) * speed * dt;
      const mz = (wants ? dz : forwardOf(this.yaw).z) * speed * dt;
      const next = nav ? nav.slide(this.x, this.z, mx, mz) : { x: this.x + mx, z: this.z + mz };
      // A girl in the way: no step that brings him closer than BODY_GAP (he can still walk away or round her).
      const blocked = others.some((o) => {
        const after = Math.hypot(next.x - o.x, next.z - o.z);
        return after < BODY_GAP && after < Math.hypot(this.x - o.x, this.z - o.z);
      });
      if (!blocked) {
        this.x = next.x;
        this.z = next.z;
      }
    }
    this.stillFor = wants ? 0 : this.stillFor + dt;
    const nextClip = wants ? clip : this.stillFor > 0.12 ? IDLE_CLIP : this.clip;
    const nextRate = nextClip === IDLE_CLIP ? 1 : nextClip === SNEAK_CLIP ? SNEAK_RATE : WALK_RATE;
    if (nextClip === this.clip && nextRate === this.rate) return false;
    this.clip = nextClip;
    this.rate = nextRate;
    return true;
  }
}

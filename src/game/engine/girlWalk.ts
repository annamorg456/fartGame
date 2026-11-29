// A girl's walk in the lean free roam (E2A; engine/girl.ts): along the nav grid's path to a spot, a sharp corner turned
// on the spot (stepping, no sliding feet), keeping clear of other bodies (she waits, then steps round them; held up too
// long, she walks on for a moment). Moves the pose it is given; says which free clip fits. No React, no three.js.
import type { NavGrid, Point } from '../core/nav.ts';
import { turnDelta } from '../world/player.ts';

/** A leg that starts more than this far round (rad) is turned into on the spot first. */
const TURN_IN_PLACE = 1.1;
/** She keeps this far (m, centre to centre) from other bodies, waits this long (s), then steps round. */
const PERSONAL = 0.62;
const WAIT_BEFORE_DETOUR = 1.6;
const GIVE_UP = 4;
const PASS_THROUGH = 1.5;

export interface Pose {
  x: number;
  z: number;
  yaw: number;
}

/** What the walk did this frame: still walking, turning on the spot, waiting for someone, or there. */
export type WalkStep = 'walk' | 'turn' | 'idle' | 'there';

export class GirlWalk {
  private path: Point[] = [];
  private waited = 0;
  private heldUp = 0;
  private passing = 0;

  /** A new way from where she is to `at` (the nav grid's path, then the spot itself). */
  start(nav: NavGrid | null, from: Pose, at: readonly number[]): void {
    const goal = { x: at[0]!, z: at[2]! };
    const a = nav?.nearestWalkable(from.x, from.z) ?? { x: from.x, z: from.z };
    const b = nav?.nearestWalkable(goal.x, goal.z) ?? goal;
    const path = nav?.findPath(a, b) ?? [goal];
    this.path = path.length ? [...path, goal] : [goal];
    this.waited = 0;
  }

  /** One frame at `pace` m/s among `bodies` (him, the others). */
  advance(dt: number, me: Pose, pace: number, nav: NavGrid | null, bodies: ReadonlyArray<{ x: number; z: number }>): WalkStep {
    const target = this.path[0];
    if (!target) return 'there';
    const dx = target.x - me.x;
    const dz = target.z - me.z;
    const dist = Math.hypot(dx, dz);
    const d = turnDelta(me.yaw, Math.atan2(dx, dz));
    if (Math.abs(d) > TURN_IN_PLACE && dist > 0.05) {
      me.yaw += Math.sign(d) * Math.min(Math.abs(d), 4.2 * dt);
      return 'turn';
    }
    const stepLen = Math.min(dist, pace * dt);
    const nx = dist > 1e-4 ? me.x + (dx / dist) * stepLen : me.x;
    const nz = dist > 1e-4 ? me.z + (dz / dist) * stepLen : me.z;
    this.passing = Math.max(0, this.passing - dt);
    const blocker = this.passing > 0 ? undefined : bodies.find((b) => {
      const next = Math.hypot(b.x - nx, b.z - nz);
      return next < PERSONAL && next < Math.hypot(b.x - me.x, b.z - me.z) - 0.002;
    });
    if (blocker) {
      this.waited += dt;
      this.heldUp += dt;
      if (this.heldUp >= GIVE_UP) {
        this.passing = PASS_THROUGH;
        this.heldUp = 0;
      } else if (this.waited >= WAIT_BEFORE_DETOUR) this.detour(nav, me, blocker);
      return 'idle';
    }
    this.waited = 0;
    if (this.passing === 0) this.heldUp = Math.max(0, this.heldUp - dt * 0.5);
    me.yaw += Math.sign(d) * Math.min(Math.abs(d), 6 * dt);
    me.x = nx;
    me.z = nz;
    if (dist - stepLen < 0.04) this.path.shift();
    return 'walk';
  }

  /** A waypoint beside the blocker (the clearer side), then the rest of the way. */
  private detour(nav: NavGrid | null, me: Pose, b: { x: number; z: number }): void {
    this.waited = 0;
    const away = { x: me.x - b.x, z: me.z - b.z };
    const len = Math.hypot(away.x, away.z) || 1;
    const side = { x: -away.z / len, z: away.x / len };
    for (const s of [1, -1]) {
      const p = { x: b.x + side.x * s * 0.85 + (away.x / len) * 0.2, z: b.z + side.z * s * 0.85 + (away.z / len) * 0.2 };
      if (nav && !nav.walkable(p.x, p.z)) continue;
      const goal = this.path[this.path.length - 1];
      if (!goal) return;
      const rest = nav?.findPath(p, goal) ?? [goal];
      this.path = [p, ...rest, goal];
      return;
    }
  }
}

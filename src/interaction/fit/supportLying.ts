// Lying support (SPEC §43.1, QR1): the room along a lying body, measured level from the pelvis with rays straight down
// every 5 cm (× scale): how far the surface goes toward the head and the feet, what rises at each end (armrest, pillow)
// and the width across. The room floor plane counts as a surface (lying on the floor has room everywhere). A single
// low sample (a cushion seam, the gap at a folded duvet) or a single bump does not end the surface: a drop or a rise
// has to hold for two samples. Under a lid (lying inside a closed prank box) the inner walls end the room. Pure.
import {
  dirToSeat, dirToWorld, firstFacing, groundAt, horizontalUnit, levelSpace, type MeasureInput, scaleOf, toSeat, toWorld,
  type Vec3,
} from './supportRays.ts';
import type { Walls } from './support.ts';

/** Room along the body for lying: distance from the pelvis to where the surface ends or rises, and the rise. */
export interface LyingEnd {
  room: number;
  /** Height of what rises at that end above the surface (armrest, pillow), or null when the surface just ends. */
  rise: number | null;
}

export interface LyingSupport {
  /** Surface height under the pelvis (seat space y). */
  surfaceY: number;
  head: LyingEnd;
  feet: LyingEnd;
  /** Surface width across the body at the pelvis (m). */
  width: number;
  /**
   * How the level surface climbs in seat space per meter along the body toward the head (0 in a level seat space; a
   * frame tilted to raise the head reads a flat mattress `slope` × d lower at d toward the head). Surface height at
   * `along` from the pelvis: surfaceY + slope × along. Absent = 0.
   */
  slope?: number;
  /**
   * Lying inside a closed box (under a lid): its inner walls around the seat-space origin, in the body's frame (x
   * across, z toward the head; no floor: the body rests on it), for keeping the arms and legs inside (fitInside.ts).
   * Absent elsewhere.
   */
  walls?: Walls;
}

/** The walk stops this far from the pelvis (× scale): room enough for any body. */
export const MAX_ROOM = 1.4;
/** Sample spacing along the body and the height band that still counts as the same surface (× scale). */
const STEP = 0.05;
const BAND = 0.05;
/** How far past a confirmed drop a rise (a pillow or armrest beyond a gap) still ends that side (× scale). */
const GAP_LOOK = 0.25;

type Sample = 'flat' | 'low' | 'high';

/**
 * Room along a horizontal seat-space direction for lying (from the pelvis at `pelvis`, surface at y = seatY). Under a
 * lid (`lid`, follow-up #37: lying inside a closed prank box) the probes start just under it, not on top of it, and the
 * inner wall ends the room.
 */
function lyingEnd(input: MeasureInput, pelvis: Vec3, dir: Vec3, seatY: number, s: number, lid: number | null = null): LyingEnd {
  const step = STEP * s;
  const max = MAX_ROOM * s;
  const top = lid === null ? seatY + 0.7 * s : lid - 0.01;
  const wall = lid === null ? null : firstFacing(input, [pelvis[0], seatY + 0.12 * s, pelvis[2]], dir, max, [-dir[0], 0, -dir[2]])?.distance ?? null;
  const heightAt = (d: number): number | null => groundAt(input, pelvis[0] + dir[0] * d, pelvis[2] + dir[2] * d, top, 1 * s);
  const sample = (d: number): Sample => {
    const y = heightAt(d);
    if (y === null || y < seatY - BAND * s) return 'low';
    return y > seatY + BAND * s ? 'high' : 'flat';
  };
  // The highest point over the 20 cm from d is the support at that end.
  const riseFrom = (d: number): number => {
    let rise = 0;
    for (let e = d; e <= d + 0.2 * s + 1e-9; e += step) {
      const y = heightAt(e);
      if (y !== null) rise = Math.max(rise, y - seatY);
    }
    return rise;
  };
  for (let d = step; d <= max + 1e-9; d += step) {
    if (wall !== null && d >= wall) return { room: wall, rise: null };
    const here = sample(d);
    if (here === 'flat') continue;
    const next = sample(d + step);
    if (here === 'high') {
      if (next !== 'high') continue; // a single bump (a duvet fold): the surface goes on
      return { room: d - step / 2, rise: riseFrom(d) };
    }
    if (next === 'flat') continue; // a single dip (a cushion seam, the gap in front of a pillow)
    // A confirmed drop. A pillow or armrest just past the gap is still that end's support.
    for (let e = d + step; e <= d + GAP_LOOK * s + 1e-9; e += step) {
      if (sample(e) === 'high' && sample(e + step) === 'high') return { room: d - step / 2, rise: riseFrom(e) };
    }
    return { room: d - step / 2, rise: null };
  }
  return { room: max, rise: null };
}

/** Follow-up #37: the underside of a lid straight over the pelvis (lying inside a closed box), in seat space, or null. */
function lidOver(input: MeasureInput, pelvis: Vec3, seatY: number, s: number): number | null {
  const hit = firstFacing(input, [pelvis[0], seatY + 0.05 * s, pelvis[2]], [0, 1, 0], 0.65 * s, [0, -1, 0]);
  return hit ? hit.seat[1] : null;
}

/**
 * Measures the surface a character lies on. `pelvis` is the pelvis in seat space; `axis` the horizontal seat-space
 * unit direction from the pelvis toward the head. Distances are measured level (world horizontal, heights along world
 * up) even in a tilted seat space; `surfaceY` and `slope` are given back in the seat space.
 */
export function measureLying(input: MeasureInput, pelvis: Vec3, axis: Vec3): LyingSupport {
  const s = scaleOf(input.height);
  const space = levelSpace(input.space);
  const level: MeasureInput = { ...input, space };
  const p = toSeat(space, toWorld(input.space, pelvis));
  const a = horizontalUnit(dirToSeat(space, dirToWorld(input.space, axis))) ?? [0, 0, 1];
  const seatY = groundAt(level, p[0], p[2], 0.3 * s, 0.8 * s) ?? 0;
  const lid = lidOver(level, p, seatY, s);
  const head = lyingEnd(level, p, a, seatY, s, lid);
  const feet = lyingEnd(level, p, [-a[0], 0, -a[2]], seatY, s, lid);
  const across: Vec3 = [a[2], 0, -a[0]];
  const l = lyingEnd(level, p, across, seatY, s, lid);
  const r = lyingEnd(level, p, [-across[0], 0, -across[2]], seatY, s, lid);
  const surfaceY = toSeat(input.space, toWorld(space, [p[0], seatY, p[2]]))[1];
  const toInput = (v: Vec3): Vec3 => dirToSeat(input.space, dirToWorld(space, v));
  const run = toInput(a);
  const along = Math.hypot(run[0], run[2]);
  const slope = along > 1e-6 ? run[1] / along : 0;
  const out: LyingSupport = { surfaceY, head, feet, width: l.room + r.room, ...(Math.abs(slope) > 1e-6 ? { slope } : {}) };
  if (lid !== null) {
    // The rooms are measured from the pelvis; the walls are distances from the origin.
    const offA = p[0] * a[0] + p[2] * a[2];
    const offC = p[0] * across[0] + p[2] * across[2];
    const x = horizontalUnit(toInput(across));
    const z = horizontalUnit(run);
    if (x && z) {
      out.walls = { left: offC + l.room, right: r.room - offC, front: offA + head.room, back: feet.room - offA, frame: { x, z } };
    }
  }
  return out;
}

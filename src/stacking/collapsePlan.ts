// Collapse plan (SPEC §29.7, S4): who peels off when, where everyone lands and in which fallen pose. Pure (the room is
// a surface query the app builds from downward raycasts), seeded, so Reroll gives a different valid collapse.
//   - Detach order: top first (the ones above never ride a member that already fell), the first right after the tip,
//     each next one 0.04–0.21 s after the one above (slide mode: everyone within 0.1 s of the start).
//   - Landing: the ideal spot lies along the fall direction, farther for higher members (they fall from higher up);
//     candidates around it (along, sideways, four yaws, then the other poses of the pool) are tried nearest first. A
//     candidate is valid when every footprint sample is on the floor or on one bed / couch level (never blocked
//     furniture, never outside the room, all within 12 cm of each other) and clear of the bodies already there (the
//     footprints as rectangles, shrunk 15 % so limbs may touch: no two bodies overlap, no other body's point inside).
//   - Fallen poses are dealt from the seeded, shuffled pool so neighbours differ; bodies land head first.
// No valid spot (a cramped room): the nearest landable spot ignoring other bodies, else the floor 0.7 m out (counted
// in `fallbacks`).
import type { KeyTransform, StackEvent } from '../animation/timeline/model.ts';
import {
  clampTip, clampTipAngle, type CollapseInfo, type CollapseMode, defaultTipAngle, FALL_BLEND, type FallenPose, FALLEN_POSES,
  fallDirection, TIP_DURATION,
} from './collapse.ts';
import { seededRandom } from './presets.ts';

type Vec3 = [number, number, number];
type Id = string;

export type SurfaceKind = 'floor' | 'soft' | 'blocked';
export interface SurfaceSample {
  /** World height of the highest upward-facing surface. */
  y: number;
  /** floor; soft = bed or couch top (land on it); blocked = any other furniture. */
  kind: SurfaceKind;
}
/** The surface under (x, z), or null outside the room. */
export type SurfaceQuery = (x: number, z: number) => SurfaceSample | null;

export interface CollapseMember {
  id: Id;
  /** Stack level (1 = on the base). */
  level: number;
  /** World pelvis position at the collapse start. */
  position: Vec3;
}

export interface CollapsePlanInput {
  t: number;
  /** World yaw of the fall, degrees. */
  direction: number;
  /** The tip pivot: the lowest falling level's anchor point on the base (world). */
  pivot: Vec3;
  members: readonly CollapseMember[];
  seed: number;
  surface: SurfaceQuery;
  newId: () => Id;
  mode?: CollapseMode;
  tip?: number;
  angle?: number;
  /** Points other bodies occupy (the base and anyone else nearby): landings keep clear of them. */
  occupied?: readonly Vec3[];
  pool?: readonly FallenPose[];
}

export interface CollapsePlan {
  info: CollapseInfo;
  entries: Array<{ id: Id; event: StackEvent }>;
  /** Members that got a fallback landing (no valid spot found). */
  fallbacks: number;
}

/** Footprint samples must sit within this height of the landing (one level: never half on the bed). */
const LEVEL_TOLERANCE = 0.12;
/** Landed footprints are compared shrunk to this share (limbs may touch, bodies may not overlap). */
const BODY_SHRINK = 0.85;
/** Points of bodies that do not fall stay this far outside a landing footprint (m). */
const POINT_MARGIN = 0.1;
const ALONG_STEPS = [0, 0.35, -0.35, 0.7, -0.7, 1.05, 1.4, -1.05, 1.8];
const SIDE_STEPS = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6];
const YAW_STEPS = [0, Math.PI / 2, -Math.PI / 2, Math.PI];
const GRID = 0.04;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Memoises a surface query on a 4 cm grid (the search asks for the same points many times). */
export function cachedSurface(query: SurfaceQuery): SurfaceQuery {
  const cache = new Map<string, SurfaceSample | null>();
  return (x, z) => {
    const key = `${Math.round(x / GRID)},${Math.round(z / GRID)}`;
    if (cache.has(key)) return cache.get(key)!;
    const s = query(Math.round(x / GRID) * GRID, Math.round(z / GRID) * GRID);
    cache.set(key, s);
    return s;
  };
}

/** World footprint samples of a pose at (x, z) with yaw (radians): corners, edge midpoints and centre, shrunk 10 %. */
export function footprintSamples(pose: FallenPose, x: number, z: number, yaw: number): Array<[number, number]> {
  const [x0, x1] = pose.footprint.x;
  const [z0, z1] = pose.footprint.z;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const hx = ((x1 - x0) / 2) * 0.9;
  const hz = ((z1 - z0) / 2) * 0.9;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const out: Array<[number, number]> = [];
  for (const fx of [-1, 0, 1]) {
    for (const fz of [-1, 0, 1]) {
      const lx = cx + fx * hx;
      const lz = cz + fz * hz;
      // Character space → world: yaw about +Y (x' = x cos + z sin, z' = −x sin + z cos).
      out.push([x + lx * c + lz * s, z - lx * s + lz * c]);
    }
  }
  return out;
}

/** The landing height when every sample is landable on one level, else null. */
export function landingHeight(samples: ReadonlyArray<[number, number]>, surface: SurfaceQuery): number | null {
  let lo = Infinity;
  let hi = -Infinity;
  let centre: number | null = null;
  for (let i = 0; i < samples.length; i++) {
    const [x, z] = samples[i]!;
    const s = surface(x, z);
    if (!s || s.kind === 'blocked') return null;
    lo = Math.min(lo, s.y);
    hi = Math.max(hi, s.y);
    if (hi - lo > LEVEL_TOLERANCE) return null;
    if (i === 4) centre = s.y;
  }
  return centre ?? lo;
}

/** A landed footprint as an oriented rectangle on the floor (centre, half sizes, local axes). */
export interface BodyBox {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  /** Local X and Z axes in world (x, z). */
  ax: readonly [number, number];
  az: readonly [number, number];
}

export function bodyBox(pose: FallenPose, x: number, z: number, yaw: number, shrink = 1): BodyBox {
  const [x0, x1] = pose.footprint.x;
  const [z0, z1] = pose.footprint.z;
  const lx = (x0 + x1) / 2;
  const lz = (z0 + z1) / 2;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    cx: x + lx * c + lz * s, cz: z - lx * s + lz * c, hx: ((x1 - x0) / 2) * shrink, hz: ((z1 - z0) / 2) * shrink,
    ax: [c, -s], az: [s, c],
  };
}

/** Separating-axis overlap of two rectangles. */
export function boxesOverlap(a: BodyBox, b: BodyBox): boolean {
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  for (const axis of [a.ax, a.az, b.ax, b.az]) {
    const ra = a.hx * Math.abs(axis[0] * a.ax[0] + axis[1] * a.ax[1]) + a.hz * Math.abs(axis[0] * a.az[0] + axis[1] * a.az[1]);
    const rb = b.hx * Math.abs(axis[0] * b.ax[0] + axis[1] * b.ax[1]) + b.hz * Math.abs(axis[0] * b.az[0] + axis[1] * b.az[1]);
    if (Math.abs(dx * axis[0] + dz * axis[1]) > ra + rb) return false;
  }
  return true;
}

function boxHasPoint(b: BodyBox, x: number, z: number, margin: number): boolean {
  const dx = x - b.cx;
  const dz = z - b.cz;
  return Math.abs(dx * b.ax[0] + dz * b.ax[1]) <= b.hx + margin && Math.abs(dx * b.az[0] + dz * b.az[1]) <= b.hz + margin;
}

function shuffled<T>(list: readonly T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

interface Landing {
  x: number;
  z: number;
  y: number;
  yaw: number;
  pose: FallenPose;
  box: BodyBox | null;
}

/** Plans a collapse: one fall event per member, top first. */
export function planCollapse(input: CollapsePlanInput): CollapsePlan {
  const rand = seededRandom(input.seed);
  const mode = input.mode ?? 'tip';
  const pool = input.pool?.length ? input.pool : FALLEN_POSES;
  const exact = input.surface;
  const surface = cachedSurface(exact);
  const [px, py, pz] = input.pivot;
  const top = Math.max(0, ...input.members.map((m) => m.position[1] - py));
  const tip = mode === 'slide' ? 0 : clampTip(input.tip ?? TIP_DURATION);
  const info: CollapseInfo = {
    id: input.newId(), t: r3(Math.max(0, input.t)), direction: r3(((input.direction % 360) + 360) % 360), tip,
    angle: clampTipAngle(input.angle ?? defaultTipAngle(top)), mode, seed: input.seed,
  };
  const dir = fallDirection(info.direction);
  const side: Vec3 = [dir[2], 0, -dir[0]];
  const dirYaw = Math.atan2(dir[0], dir[2]);
  const order = [...input.members].sort((a, b) => b.level - a.level || a.id.localeCompare(b.id));
  const deck = shuffled(pool, rand);
  const occupied: Array<readonly [number, number]> = (input.occupied ?? []).map((p) => [p[0], p[2]] as const);
  const landed: BodyBox[] = [];
  const entries: CollapsePlan['entries'] = [];
  let fallbacks = 0;
  let delay = mode === 'slide' ? 0 : rand() * 0.08;

  order.forEach((member, index) => {
    const rel: Vec3 = [member.position[0] - px, member.position[1] - py, member.position[2] - pz];
    const along0 = rel[0] * dir[0] + rel[2] * dir[2];
    const lateral0 = rel[0] * side[0] + rel[2] * side[2];
    const h = Math.max(0, rel[1]);
    const along = Math.max(0.5, along0 + 0.45 + h * 0.85 + (rand() - 0.5) * 0.3);
    const lateral = lateral0 * 0.6 + (rand() - 0.5) * 0.6;
    const jitter = (rand() - 0.5) * (100 * Math.PI / 180);
    const first = deck[index % deck.length]!;
    const poses = [first, ...deck.filter((p) => p !== first)];

    const tryLand = (pose: FallenPose, avoidBodies: boolean): Landing | null => {
      const candidates: Array<{ a: number; l: number; yaw: number; cost: number }> = [];
      for (const da of ALONG_STEPS) {
        for (const dl of SIDE_STEPS) {
          for (const dy of YAW_STEPS) {
            const a = along + da;
            if (a < 0.25) continue;
            candidates.push({ a, l: lateral + dl, yaw: dirYaw - pose.headYaw + jitter + dy, cost: Math.abs(da) + 0.8 * Math.abs(dl) + 0.15 * Math.abs(dy) });
          }
        }
      }
      candidates.sort((p, q) => p.cost - q.cost);
      for (const c of candidates) {
        const x = px + dir[0] * c.a + side[0] * c.l;
        const z = pz + dir[2] * c.a + side[2] * c.l;
        const box = bodyBox(pose, x, z, c.yaw, BODY_SHRINK);
        if (avoidBodies) {
          if (landed.some((other) => boxesOverlap(box, other))) continue;
          const full = bodyBox(pose, x, z, c.yaw);
          if (occupied.some(([ox, oz]) => boxHasPoint(full, ox, oz, POINT_MARGIN))) continue;
        }
        const samples = footprintSamples(pose, x, z, c.yaw);
        // The cached grid finds candidates fast; the chosen one is confirmed on the exact surface.
        if (landingHeight(samples, surface) === null) continue;
        const y = landingHeight(samples, exact);
        if (y === null) continue;
        return { x, z, y, yaw: c.yaw, pose, box };
      }
      return null;
    };

    let landing: Landing | null = null;
    for (const pose of poses) {
      landing = tryLand(pose, true);
      if (landing) break;
    }
    if (!landing) {
      fallbacks++;
      landing = tryLand(first, false) ?? {
        x: px + dir[0] * 0.7, z: pz + dir[2] * 0.7, y: 0, yaw: dirYaw - first.headYaw, pose: first, box: null,
      };
    }
    if (landing.box) landed.push(landing.box);

    if (index > 0) delay += mode === 'slide' ? rand() * 0.1 / Math.max(1, order.length) : 0.04 + rand() * 0.17;
    const spot: KeyTransform = {
      position: [r3(landing.x), r3(landing.y), r3(landing.z)],
      rotationDeg: [0, r3(((landing.yaw * 180) / Math.PI) % 360), 0],
      scale: [1, 1, 1],
    };
    entries.push({
      id: member.id,
      event: {
        id: input.newId(), t: r3(info.t + tip + delay), kind: 'fall', duration: FALL_BLEND,
        height: r3(mode === 'slide' ? 0.05 : 0.09 + rand() * 0.12), spot, clipId: landing.pose.clipId, collapse: { ...info },
      },
    });
  });
  return { info, entries, fallbacks };
}

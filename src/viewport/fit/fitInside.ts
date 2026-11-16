// Inside boxes (SPEC §43.1, QR1; BOX1 §37.2): hands, elbows, knees and feet of a character sitting, kneeling,
// crouching or lying inside a hollow prop are kept inside its measured inner walls, in the box's own frame (a box
// turned against the character clamps against its real sides), under its rim and above its inner floor. Each limb
// whose middle joint, end joint or tip (fingertips, toes) is outside is bent back in by two-bone IK: the end goes to
// its clamped position (moved further in when the tip pokes out; lifted off the inner floor by a few cm at most: a
// body sunk deeper is a placement fault, not a limb one), and the middle joint turns about the root–end line to the
// nearest place inside (a knee too long for the box rises or opens out; it does not cross the other shin). A result
// is kept only when the limb ends up clearly less outside than the clip had it (a limb that cannot fit is left alone
// rather than twisted sideways). No React.
import type { Object3D } from 'three';
import type { Vec3, Walls } from '../../interaction/fit/support.ts';
import { bestBend, clampInside, outsideWalls, towardMiddle } from '../../interaction/fit/walls.ts';
import { type FitContext, SIDES } from './fitContext.ts';
import { ikChain, jointsAt } from './fitRig.ts';

/** Extra room kept between a limb and the wall (m × scale). */
const CLEARANCE = 0.012;
/** Knees and elbows are kept off the walls only: one under the inner floor means the body sank (placement). */
const NO_FLOOR = Number.NEGATIVE_INFINITY;
/** The end is lifted off the inner floor by at most this (m × scale). */
const MAX_FLOOR_LIFT = 0.06;
/** Out by less than this (m) counts as inside. */
const SLACK = 0.003;
/** A clamp that does not get the limb inside has to bring it in by at least this (m × scale) to replace the clip's. */
const MIN_GAIN = 0.02;

interface Limb {
  bones: readonly [string, string, string];
  /** Fingertips or toes. */
  tip: string;
  /** Limb radius, tip radius and the end joint's height above a floor it rests on (× scale). */
  radius: number;
  tipRadius: number;
  floor: number;
}

const limbsOf = (side: string): Limb[] => [
  { bones: [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`], tip: `middle_03_${side}`, radius: 0.045, tipRadius: 0.012, floor: 0.03 },
  { bones: [`thigh_${side}`, `calf_${side}`, `foot_${side}`], tip: `ball_${side}`, radius: 0.06, tipRadius: 0.025, floor: 0.065 },
];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

type Quat = { x: number; y: number; z: number; w: number };

function restore(nodes: readonly Object3D[], quaternions: readonly Quat[]): void {
  nodes.forEach((n, i) => {
    const q = quaternions[i];
    if (q) n.quaternion.set(q.x, q.y, q.z, q.w);
  });
  nodes[0]?.updateMatrixWorld(true);
}

function keepLimbInside(ctx: FitContext, walls: Walls, limb: Limb): void {
  const s = ctx.s;
  const [rootBone, midBone, endBone] = limb.bones;
  const r = (limb.radius + CLEARANCE) * s;
  const rt = (limb.tipRadius + CLEARANCE) * s;
  const tipFloor = limb.tipRadius * s;
  const read = (): { root: Vec3; mid: Vec3; end: Vec3; tip: Vec3 | null; out: number } | null => {
    const j = jointsAt(ctx.runtime, ctx.space, [rootBone, midBone, endBone] as const);
    const root = j?.[rootBone];
    const mid = j?.[midBone];
    const end = j?.[endBone];
    if (!root || !mid || !end) return null;
    const tip = jointsAt(ctx.runtime, ctx.space, [limb.tip] as const)?.[limb.tip] ?? null;
    const out = outsideWalls(mid, walls, limb.radius * s, NO_FLOOR) + outsideWalls(end, walls, limb.radius * s, limb.floor * s)
      + (tip ? outsideWalls(tip, walls, rt, tipFloor) : 0);
    return { root, mid, end, tip, out };
  };
  const clip = read();
  if (!clip || clip.out < SLACK) return;
  const nodes = limb.bones.map((b) => ctx.runtime.boneWorld(b)).filter((n): n is Object3D => Boolean(n));
  const saved: Quat[] = nodes.map((n) => n.quaternion.clone());
  const { root, mid, end, tip } = clip;
  // The end goes in, further by however much the tip still pokes out.
  const tipShift: Vec3 = tip && outsideWalls(tip, walls, rt, tipFloor) >= SLACK ? sub(clampInside(tip, walls, rt, tipFloor), tip) : [0, 0, 0];
  const endTarget = clampInside([end[0] + tipShift[0], end[1] + tipShift[1], end[2] + tipShift[2]], walls, r, limb.floor * s);
  endTarget[1] = Math.min(endTarget[1], end[1] + MAX_FLOOR_LIFT * s);
  const l1 = Math.hypot(mid[0] - root[0], mid[1] - root[1], mid[2] - root[2]);
  const l2 = Math.hypot(end[0] - mid[0], end[1] - mid[1], end[2] - mid[2]);
  const pole = bestBend(root, endTarget, l1, l2, walls, r, mid) ?? towardMiddle(clampInside(mid, walls, r, NO_FLOOR), walls, 0.15);
  ikChain(ctx.runtime, ctx.space, limb.bones, endTarget, pole, ctx.weight);
  const best = read()?.out ?? Infinity;
  // Inside now, or clearly further in than the clip had it; else the clip's limb stays.
  if (best >= SLACK && best > clip.out - Math.min(clip.out, MIN_GAIN * s) * Math.min(1, ctx.weight)) restore(nodes, saved);
}

export function keepLimbsInside(ctx: FitContext, walls: Walls): void {
  for (const side of SIDES) for (const limb of limbsOf(side)) keepLimbInside(ctx, walls, limb);
}

// QR1 (SPEC §43.1), follow-up #44: inside a box the Fit bends a leg back in through the walls of the box's own frame
// (fingertips and toes included) and never leaves a limb further out than the clip had it.
import { Bone, Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { SeatSpace, Vec3, Walls } from '../../interaction/fit/support.ts';
import { outsideWalls } from '../../interaction/fit/walls.ts';
import type { FitContext } from './fitContext.ts';
import { keepLimbsInside } from './fitInside.ts';

const SPACE: SeatSpace = { origin: [0, 0, 0], left: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1] };

/** A left leg: hip at 0.5 m, thigh straight forward, shin straight down, toes forward. */
function leg(): { ctx: FitContext; bones: Map<string, Bone> } {
  const root = new Object3D();
  const make = (name: string, parent: Object3D, p: Vec3): Bone => {
    const b = new Bone();
    b.name = name;
    b.position.set(...p);
    parent.add(b);
    return b;
  };
  const thigh = make('thigh_l', root, [0, 0.5, 0]);
  const calf = make('calf_l', thigh, [0, 0, 0.42]);
  const foot = make('foot_l', calf, [0, -0.42, 0]);
  make('ball_l', foot, [0, -0.06, 0.08]);
  root.updateMatrixWorld(true);
  const bones = new Map<string, Bone>();
  root.traverse((o) => {
    if (o instanceof Bone) bones.set(o.name, o);
  });
  const runtime = { root, limbRig: false, boneWorld: (n: string) => bones.get(n) ?? null };
  const ctx = { runtime, space: SPACE, weight: 1, s: 1 } as unknown as FitContext;
  return { ctx, bones };
}

const at = (bones: Map<string, Bone>, name: string): Vec3 => {
  const v = bones.get(name)!.getWorldPosition(new Vector3());
  return [v.x, v.y, v.z];
};
const outside = (bones: Map<string, Bone>, walls: Walls): number =>
  outsideWalls(at(bones, 'calf_l'), walls, 0.06, Number.NEGATIVE_INFINITY) + outsideWalls(at(bones, 'foot_l'), walls, 0.06, 0.065)
  + outsideWalls(at(bones, 'ball_l'), walls, 0.037, 0.025);

describe('keepLimbsInside', () => {
  it('bends a knee and toes poking through the front wall back inside, the knee opening out to fit', () => {
    const { ctx, bones } = leg();
    const walls: Walls = { left: 0.4, right: 0.4, front: 0.45, back: 0.4, floor: 0 };
    const before = outside(bones, walls);
    keepLimbsInside(ctx, walls);
    expect(before).toBeGreaterThan(0.1);
    expect(outside(bones, walls)).toBeLessThan(0.003);
    expect(at(bones, 'ball_l')[2]).toBeLessThanOrEqual(0.45 - 0.025);
    expect(Math.abs(at(bones, 'calf_l')[0])).toBeGreaterThan(0.05);
  });

  it('clamps against a turned box in its own frame', () => {
    const { ctx, bones } = leg();
    const a = (30 * Math.PI) / 180;
    const walls: Walls = { left: 0.5, right: 0.5, front: 0.4, back: 0.5, frame: { x: [Math.cos(a), 0, -Math.sin(a)], z: [Math.sin(a), 0, Math.cos(a)] } };
    expect(outside(bones, walls)).toBeGreaterThan(0.05);
    keepLimbsInside(ctx, walls);
    expect(outside(bones, walls)).toBeLessThan(0.01);
  });

  it('leaves a limb that cannot fit as the clip had it, never further out', () => {
    const { ctx, bones } = leg();
    const walls: Walls = { left: 0.12, right: 0.12, front: 0.12, back: 0.12, floor: 0.2 };
    const before = outside(bones, walls);
    const knee = at(bones, 'calf_l');
    keepLimbsInside(ctx, walls);
    expect(outside(bones, walls)).toBeLessThanOrEqual(before + 1e-9);
    if (outside(bones, walls) > before - 0.02) expect(at(bones, 'calf_l')).toEqual(knee);
  });

  it('lets a knee stick out over the rim', () => {
    const { ctx, bones } = leg();
    const walls: Walls = { left: 0.4, right: 0.4, front: 0.3, back: 0.4, floor: 0, top: 0.4 };
    keepLimbsInside(ctx, walls);
    // The foot and toes come in under the rim; the knee stays forward, over the rim, instead of opening out sideways.
    expect(at(bones, 'ball_l')[2]).toBeLessThanOrEqual(0.3 - 0.025);
    const knee = at(bones, 'calf_l');
    expect(knee[1]).toBeGreaterThan(0.4);
    expect(knee[2]).toBeGreaterThan(0.3);
    expect(Math.abs(knee[0])).toBeLessThan(0.01);
  });
});

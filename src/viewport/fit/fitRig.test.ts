// Follow-up #44 (SPEC §48.4): the back fit rolls the pelvis about the hips with the knees and feet kept, and a
// cross-legged foot turns up about its ankle until the toes clear the seat.
import { Bone, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { SeatSpace, Vec3 } from '../../interaction/fit/support.ts';
import { leanPelvis, liftToes } from './fitRig.ts';

const SPACE: SeatSpace = { origin: [0, 0, 0], left: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1] };

/** A seated lower body: pelvis at 0.55 m, hips 9 cm to each side, thighs forward, shins down, feet forward. */
function body(): { runtime: CharacterRuntime; bones: Map<string, Bone> } {
  const root = new Object3D();
  const make = (name: string, parent: Object3D, p: Vec3): Bone => {
    const b = new Bone();
    b.name = name;
    b.position.set(...p);
    parent.add(b);
    return b;
  };
  const pelvis = make('pelvis', root, [0, 0.55, -0.05]);
  make('spine_01', pelvis, [0, 0.1, 0]);
  for (const [side, x] of [['l', 0.09], ['r', -0.09]] as const) {
    const thigh = make(`thigh_${side}`, pelvis, [x, -0.05, 0.05]);
    const calf = make(`calf_${side}`, thigh, [0, 0, 0.42]);
    const foot = make(`foot_${side}`, calf, [0, -0.42, 0]);
    make(`ball_${side}`, foot, [0, -0.06, 0.12]);
  }
  root.updateMatrixWorld(true);
  const bones = new Map<string, Bone>();
  root.traverse((o) => {
    if (o instanceof Bone) bones.set(o.name, o);
  });
  return { runtime: { boneWorld: (n: string) => bones.get(n) } as unknown as CharacterRuntime, bones };
}

const at = (bones: Map<string, Bone>, name: string): Vector3 => bones.get(name)!.getWorldPosition(new Vector3());

describe('leanPelvis', () => {
  it('rolls the pelvis about the hips: hips, knees and feet stay, the spine leans back', () => {
    const { runtime, bones } = body();
    const hips: Vec3 = [0, 0.5, 0];
    const before = ['thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r'].map((n) => [n, at(bones, n)] as const);
    const thighWorld = bones.get('thigh_l')!.getWorldQuaternion(new Quaternion());
    const spine = at(bones, 'spine_01');
    leanPelvis(runtime, SPACE, hips, (-10 * Math.PI) / 180);
    for (const [name, p] of before) expect(at(bones, name).distanceTo(p)).toBeLessThan(1e-6);
    expect(bones.get('thigh_l')!.getWorldQuaternion(new Quaternion()).angleTo(thighWorld)).toBeLessThan(1e-6);
    // About +left by a negative angle: the part above the hips moves back (−z).
    expect(at(bones, 'spine_01').z).toBeLessThan(spine.z - 0.01);
    expect(at(bones, 'spine_01').distanceTo(new Vector3(...hips))).toBeCloseTo(spine.distanceTo(new Vector3(...hips)), 6);
  });

  it('does nothing for a zero angle', () => {
    const { runtime, bones } = body();
    const p = at(bones, 'spine_01');
    leanPelvis(runtime, SPACE, [0, 0.5, 0], 0);
    expect(at(bones, 'spine_01').distanceTo(p)).toBeLessThan(1e-9);
  });
});

describe('liftToes', () => {
  it('turns the foot up about the ankle until the ball reaches the height, heading and length kept', () => {
    const { runtime, bones } = body();
    const ankle = at(bones, 'foot_l');
    const ball = at(bones, 'ball_l');
    const minY = ball.y + 0.04;
    liftToes(runtime, SPACE, 'l', minY, 1);
    const after = at(bones, 'ball_l');
    expect(after.y).toBeCloseTo(minY, 4);
    expect(after.distanceTo(ankle)).toBeCloseTo(ball.distanceTo(ankle), 6);
    expect(at(bones, 'foot_l').distanceTo(ankle)).toBeLessThan(1e-9);
    expect(after.x).toBeCloseTo(ball.x, 6);
    expect(after.z).toBeGreaterThan(ankle.z);
  });

  it('leaves toes already above the height alone', () => {
    const { runtime, bones } = body();
    const ball = at(bones, 'ball_l');
    liftToes(runtime, SPACE, 'l', ball.y - 0.01, 1);
    expect(at(bones, 'ball_l').distanceTo(ball)).toBeLessThan(1e-9);
  });
});

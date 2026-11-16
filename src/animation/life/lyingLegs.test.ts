// Follow-up #44: the lying idle shift rolls and lifts the hips, and the legs swing back about them so the heels stay
// where the clip put them (it lifted one heel about 2 cm off the floor: 08 Max, 13 Jake hover:leg 4–4.7 cm).
import { Bone, Object3D, Quaternion, Skeleton, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { idleLife, LYING_SHIFT_LIFT } from './idle.ts';
import { EMPTY_LIFE_PLAN, LifeRig } from './rig.ts';
import { DEFAULT_LIFE } from './settings.ts';

const SEED = 11;

/** A time with a full lying shift (the pelvis roll near its peak). */
function shiftTime(seed: number): number {
  for (let t = 0; t < 300; t += 0.25) {
    const pelvis = idleLife({ seed, t, liveliness: 0.5, posture: 'lie', weight: 1 }).bones.find(([b]) => b === 'pelvis');
    if (pelvis && Math.abs(pelvis[1][1]) > 2.5) return t;
  }
  return -1;
}

/** A body on its back (rest = identity, the pelvis turned so the spine runs along −Z and the legs along +Z). */
function supine(): { root: Object3D; skeleton: Skeleton; bones: Map<string, Bone> } {
  const bones = new Map<string, Bone>();
  const bone = (name: string, parent: Object3D, at: [number, number, number]): Bone => {
    const b = new Bone();
    b.name = name;
    b.position.set(...at);
    parent.add(b);
    bones.set(name, b);
    return b;
  };
  const root = new Object3D();
  const pelvis = bone('pelvis', root, [0, 0.12, 0]);
  pelvis.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  const spine = bone('spine_02', pelvis, [0, 0.25, 0]);
  const chest = bone('spine_03', spine, [0, 0.15, 0]);
  const neck = bone('neck_01', chest, [0, 0.2, 0]);
  bone('head', neck, [0, 0.1, 0]);
  for (const [side, x] of [['l', 0.09], ['r', -0.09]] as const) {
    const thigh = bone(`thigh_${side}`, pelvis, [x, 0, 0]);
    const calf = bone(`calf_${side}`, thigh, [0, -0.45, 0]);
    bone(`foot_${side}`, calf, [0, -0.42, 0]);
  }
  root.updateMatrixWorld(true);
  return { root, skeleton: new Skeleton([...bones.values()]), bones };
}

describe('lying idle shift keeps the heels planted', () => {
  it('rolls and lifts the hips while each ankle stays where it was', () => {
    const t = shiftTime(SEED);
    expect(t).toBeGreaterThanOrEqual(0);
    const { root, skeleton, bones } = supine();
    const rest = new Map([...bones.keys()].map((n) => [n, new Quaternion()]));
    const rig = new LifeRig(skeleton, rest, SEED, null);
    rig.setSettings({ ...DEFAULT_LIFE, liveliness: 0.5 });
    rig.setPlan(EMPTY_LIFE_PLAN, null);
    const at = (name: string): Vector3 => bones.get(name)!.getWorldPosition(new Vector3());
    const feet = [at('foot_l'), at('foot_r')];
    const hips = [at('thigh_l'), at('thigh_r')];
    rig.applyBody(t, { posture: 'lie', walking: 0, root });
    root.updateMatrixWorld(true);
    // The hips moved (the rise, and the roll lifts one of them more)…
    const moved = Math.max(at('thigh_l').distanceTo(hips[0]!), at('thigh_r').distanceTo(hips[1]!));
    expect(moved).toBeGreaterThan(LYING_SHIFT_LIFT * 0.8);
    // …the ankles did not.
    expect(at('foot_l').distanceTo(feet[0]!)).toBeLessThan(0.001);
    expect(at('foot_r').distanceTo(feet[1]!)).toBeLessThan(0.001);
  });
});

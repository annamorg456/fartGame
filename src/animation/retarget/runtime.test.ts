import { AnimationClip, Bone, Group, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { LiveRetarget, retargetToSs } from './runtime.ts';

/** pelvis → spine_01 → upperarm_l → lowerarm_l → hand_l, plus thigh_l → calf_l (names prefixed). `armDown` tilts the arm (A-pose). */
function makeRig(prefix: string, armDown: number): { space: Group; bones: Bone[]; byName: (n: string) => Bone } {
  const space = new Group();
  const bones: Bone[] = [];
  const bone = (name: string, parent: Bone | Group, pos: [number, number, number]): Bone => {
    const b = new Bone();
    b.name = `${prefix}${name}`;
    b.position.set(...pos);
    parent.add(b);
    bones.push(b);
    return b;
  };
  const pelvis = bone('pelvis', space, [0, 1, 0]);
  const spine = bone('spine_01', pelvis, [0, 0.3, 0]);
  const arm = bone('upperarm_l', spine, [0.2, 0.2, 0]);
  arm.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), -armDown);
  const fore = bone('lowerarm_l', arm, [0.3, 0, 0]);
  bone('hand_l', fore, [0.25, 0, 0]);
  const thigh = bone('thigh_l', pelvis, [0.1, -0.05, 0]);
  bone('calf_l', thigh, [0, -0.45, 0]);
  space.updateMatrixWorld(true);
  return { space, bones, byName: (n) => bones.find((b) => b.name === `${prefix}${n}`)! };
}

const ROLES = ['pelvis', 'spine_01', 'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_l', 'calf_l'];
const mapFor = (prefix: string): Record<string, string> => Object.fromEntries(ROLES.map((r) => [r, `${prefix}${r}`]));

function direction(a: Bone, b: Bone): Vector3 {
  a.updateWorldMatrix(true, false);
  b.updateWorldMatrix(true, false);
  return b.getWorldPosition(new Vector3()).sub(a.getWorldPosition(new Vector3())).normalize();
}

describe('runtime retargeting (B17, SPEC §7.3)', () => {
  it('copies a pose 1:1 between identical rigs', () => {
    const src = makeRig('', 0);
    const tgt = makeRig('x_', 0);
    const live = new LiveRetarget({ bones: src.bones, space: src.space }, { bones: tgt.bones, space: tgt.space }, mapFor('x_'));
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.7);
    src.byName('upperarm_l').quaternion.copy(q);
    src.byName('pelvis').position.y = 0.9;
    live.apply();
    expect(tgt.byName('upperarm_l').quaternion.angleTo(q)).toBeLessThan(1e-5);
    expect(tgt.byName('pelvis').position.y).toBeCloseTo(0.9, 5);
  });

  it('converts T-pose motion onto an A-pose rig (world directions match)', () => {
    const src = makeRig('', 0);
    const tgt = makeRig('a_', Math.PI / 4);
    const live = new LiveRetarget({ bones: src.bones, space: src.space }, { bones: tgt.bones, space: tgt.space }, mapFor('a_'));
    live.apply();
    // At rest the A-pose rig takes the source's T-pose.
    expect(direction(tgt.byName('upperarm_l'), tgt.byName('lowerarm_l')).distanceTo(new Vector3(1, 0, 0))).toBeLessThan(1e-4);
    src.byName('upperarm_l').quaternion.setFromAxisAngle(new Vector3(0, 0, 1), 1.2);
    src.byName('lowerarm_l').quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.5);
    live.apply();
    const want = direction(src.byName('lowerarm_l'), src.byName('hand_l'));
    expect(direction(tgt.byName('lowerarm_l'), tgt.byName('hand_l')).distanceTo(want)).toBeLessThan(1e-4);
    live.reset();
    expect(tgt.byName('upperarm_l').quaternion.angleTo(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 4))).toBeLessThan(1e-6);
  });

  it('round-trips an embedded animation through the ss skeleton', () => {
    const imp = makeRig('m_', Math.PI / 5);
    const ss = makeRig('', 0);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.8).multiply(imp.byName('upperarm_l').quaternion);
    const track = new QuaternionKeyframeTrack('m_upperarm_l.quaternion', [0, 1], [...imp.byName('upperarm_l').quaternion.toArray(), ...turn.toArray()]);
    const clip = retargetToSs(new AnimationClip('wave', 1, [track]), { bones: imp.bones, space: imp.space, root: imp.space },
      { bones: ss.bones, space: ss.space }, mapFor('m_'), 'importclip.test.0');
    expect(clip.duration).toBeCloseTo(1, 5);
    const arm = clip.tracks.find((t) => t.name === 'upperarm_l.quaternion');
    expect(arm).toBeDefined();
    // Last frame on ss, then back onto the imported rig: the arm points where the animation pointed it.
    const values = arm!.values;
    const last = values.length / 4 - 1;
    ss.byName('upperarm_l').quaternion.fromArray(values, last * 4);
    const back = makeRig('b_', Math.PI / 5);
    const live = new LiveRetarget({ bones: ss.bones, space: ss.space }, { bones: back.bones, space: back.space }, mapFor('b_'));
    live.apply();
    imp.byName('upperarm_l').quaternion.copy(turn);
    const want = direction(imp.byName('upperarm_l'), imp.byName('lowerarm_l'));
    expect(direction(back.byName('upperarm_l'), back.byName('lowerarm_l')).distanceTo(want)).toBeLessThan(1e-3);
  });
});

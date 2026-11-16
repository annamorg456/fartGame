import { Bone, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { FingerRig, palmSide } from './fingerRig.ts';
import { FINGER_NAMES, fingerBone } from './fingers.ts';

const DEG = Math.PI / 180;
const X = new Vector3(1, 0, 0);

/**
 * A synthetic hand: fingers along +Y, knuckles across X (index toward +X on the left hand, −X on the right), so the
 * palm faces −Z on both (curling toward the palm turns a finger about −X).
 */
function hand(side: 'l' | 'r'): { bones: Map<string, Bone>; rest: Map<string, Quaternion> } {
  const bones = new Map<string, Bone>();
  const rest = new Map<string, Quaternion>();
  const root = new Bone();
  root.name = `hand_${side}`;
  bones.set(root.name, root);
  const mirror = side === 'l' ? 1 : -1;
  const knuckle: Record<string, number> = { thumb: 0.035, index: 0.02, middle: 0, ring: -0.015, pinky: -0.03 };
  for (const finger of FINGER_NAMES) {
    let parent = root;
    for (const joint of [0, 1, 2] as const) {
      const bone = new Bone();
      bone.name = fingerBone(finger, joint, side);
      if (joint === 0) bone.position.set((knuckle[finger] ?? 0) * mirror, 0.08, 0);
      else bone.position.set(0, 0.035, 0);
      parent.add(bone);
      bones.set(bone.name, bone);
      rest.set(bone.name, new Quaternion());
      parent = bone;
    }
  }
  return { bones, rest };
}

/** A grip overlay: every joint curls toward the palm by 30°, except the knuckles listed, which bend 10° backward. */
function grip(side: 'l' | 'r', backward: readonly string[]): Map<string, Quaternion> {
  const out = new Map<string, Quaternion>();
  for (const finger of FINGER_NAMES) {
    for (const joint of [0, 1, 2] as const) {
      const name = fingerBone(finger, joint, side);
      out.set(name, new Quaternion().setFromAxisAngle(X, backward.includes(name) ? 10 * DEG : -30 * DEG));
    }
  }
  return out;
}

describe('finger rig flex axes', () => {
  it('finds the palm normal from the knuckle layout, mirrored per side', () => {
    const l = palmSide('l', new Vector3(0, 0.08, 0), new Vector3(0.02, 0.08, 0), new Vector3(-0.03, 0.08, 0));
    const r = palmSide('r', new Vector3(0, 0.08, 0), new Vector3(-0.02, 0.08, 0), new Vector3(0.03, 0.08, 0));
    expect(l?.z).toBeCloseTo(-1, 6);
    expect(r?.z).toBeCloseTo(-1, 6);
    expect(palmSide('l', new Vector3(0, 0.08, 0), new Vector3(0, 0.08, 0), new Vector3(0, 0.08, 0))).toBeNull();
  });

  it('signs every flex axis so a positive curl turns the finger toward the palm', () => {
    for (const side of ['l', 'r'] as const) {
      const { bones, rest } = hand(side);
      const rig = new FingerRig(bones, rest);
      // The overlay bends both index knuckles and the left middle knuckle backward (as the real hand_grip does).
      const back = [fingerBone('index', 0, side), ...(side === 'l' ? [fingerBone('middle', 0, side)] : [])];
      expect(rig.measure(grip(side, back))).toBe(true);
      // Every joint turned 20° toward the palm reads +20 (the backward knuckles included).
      for (const finger of FINGER_NAMES.filter((f) => f !== 'thumb')) {
        for (const joint of [0, 1, 2] as const) bones.get(fingerBone(finger, joint, side))!.quaternion.setFromAxisAngle(X, -20 * DEG);
      }
      const curls = rig.curls(side);
      for (const finger of ['index', 'middle', 'ring', 'pinky'] as const) {
        for (const c of curls[finger]) expect(c).toBeCloseTo(20, 3);
      }
      // A curl applied through a shape moves the fingertip toward the palm (−Z).
      for (const b of bones.values()) b.quaternion.identity();
      const shape = Object.fromEntries(FINGER_NAMES.map((f) => [f, { curl: [30, 30, 30] as const, spread: 0 }])) as Parameters<FingerRig['apply']>[1]['shape'];
      rig.apply(side, { shape, weight: 1, relax: false });
      bones.get(`hand_${side}`)!.updateMatrixWorld(true);
      const tip = bones.get(fingerBone('index', 2, side))!.localToWorld(new Vector3(0, 0.02, 0));
      expect(tip.z).toBeLessThan(-0.03);
      // The palm axis the rig reports now faces the palm.
      expect(rig.palm(side)!.palm.z).toBeLessThan(-0.9);
    }
  });
});

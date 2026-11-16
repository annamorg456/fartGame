import { Bone, Group, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { POINT_COUNT, RAGDOLL_POINTS } from './points.ts';
import { applyRagdoll, captureRagdoll, limbHinges } from './rig.ts';

/**
 * A left arm in a T-pose along +X (a chest bone at the origin): every arm bone's local Y (the bone axis) points along
 * +X and its local X along −Y, so the elbow hinge (the forearm's local X) bends the forearm toward +Z (forward).
 */
function arm(): { root: Group; bones: Map<string, Bone>; rest: Map<string, Quaternion> } {
  const root = new Group();
  const restWorld = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
  const bones = new Map<string, Bone>();
  const make = (name: string, parent: Bone | Group, pos: [number, number, number], q: Quaternion): Bone => {
    const b = new Bone();
    b.name = name;
    b.position.set(...pos);
    b.quaternion.copy(q);
    parent.add(b);
    bones.set(name, b);
    return b;
  };
  const chest = make('spine_03', root, [0, 1.35, 0], new Quaternion());
  const upper = make('upperarm_l', chest, [0.18, 0.07, 0], restWorld);
  const lower = make('lowerarm_l', upper, [0, 0.3, 0], new Quaternion());
  make('hand_l', lower, [0, 0.25, 0], new Quaternion());
  root.updateMatrixWorld(true);
  const rest = new Map<string, Quaternion>();
  for (const [name, b] of bones) rest.set(name, b.getWorldQuaternion(new Quaternion()));
  return { root, bones, rest };
}

const PI = Object.fromEntries(RAGDOLL_POINTS.map((n, i) => [n, i])) as Record<string, number>;

describe('ragdoll on the bones (rig.ts)', () => {
  it('bends the elbow in its hinge: the upper arm rolls instead of the forearm bending sideways', () => {
    const { root, bones, rest } = arm();
    const hinges = limbHinges(rest);
    expect(hinges.get('upperarm_l')!.distanceTo(new Vector3(1, 0, 0))).toBeLessThan(1e-9);
    const start = captureRagdoll(bones);
    // The ragdoll bends the elbow 90° with the forearm up (+Y): a humerus rolled 90° out ("hands up").
    const pts = new Float32Array(start.points);
    const e = PI.elbow_l! * 3;
    const w = PI.wrist_l! * 3;
    pts[w] = pts[e]!;
    pts[w + 1] = pts[e + 1]! + 0.25;
    pts[w + 2] = pts[e + 2]!;
    expect(pts.length).toBe(POINT_COUNT * 3);

    applyRagdoll(bones, start, pts, 1, hinges);
    root.updateMatrixWorld(true);
    const local = bones.get('lowerarm_l')!.quaternion;
    // A pure hinge: the forearm turns about its own local X only, +90° (flexion).
    expect(Math.abs(local.y)).toBeLessThan(1e-6);
    expect(Math.abs(local.z)).toBeLessThan(1e-6);
    expect((2 * Math.atan2(local.x, local.w) * 180) / Math.PI).toBeCloseTo(90, 3);
    // The hand ends at the wrist point.
    const hand = bones.get('hand_l')!.getWorldPosition(new Vector3());
    expect(hand.distanceTo(new Vector3(pts[w], pts[w + 1], pts[w + 2]))).toBeLessThan(1e-5);

    // Without the hinges the forearm bends about the world Z: 90° out of its hinge (the old shortest-arc look).
    const plain = arm();
    applyRagdoll(plain.bones, captureRagdoll(plain.bones), pts, 1);
    const q = plain.bones.get('lowerarm_l')!.quaternion;
    expect(Math.hypot(q.y, q.z)).toBeGreaterThan(0.5);
  });

  it('leaves a nearly straight limb alone (no bend plane to align)', () => {
    const { bones, rest } = arm();
    const start = captureRagdoll(bones);
    const before = bones.get('upperarm_l')!.quaternion.clone();
    applyRagdoll(bones, start, start.points, 1, limbHinges(rest));
    expect(bones.get('upperarm_l')!.quaternion.angleTo(before)).toBeLessThan(1e-6);
  });
});

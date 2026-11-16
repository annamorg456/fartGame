import { Bone, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BODY } from '../../character/body/params.ts';
import { chainOffsets, type ChainPose, projectTarget, quat, quatOfRotVec, resolveDelta } from './limbIk.ts';
import { buildProxies, PROXY_DEFS, proxyRadii, type Vec3 } from './proxies.ts';
import { segmentVsPlane, segmentVsSegment } from './shapes.ts';
import { CONTACT_TOLERANCE, SOFT_RIGID_LIMIT, SOFT_SOFT_LIMIT, softSplit } from './softContact.ts';

/** A standing body facing +Z (its left is +X), roughly at height 1. */
export const STANDING: Record<string, Vec3> = {
  pelvis: [0, 0.95, 0], spine_01: [0, 1.05, 0], spine_02: [0, 1.15, 0], spine_03: [0, 1.28, 0], neck_01: [0, 1.48, 0], head: [0, 1.56, 0],
  thigh_l: [0.09, 0.92, 0], calf_l: [0.09, 0.5, 0.01], foot_l: [0.09, 0.07, 0], ball_l: [0.09, 0.025, 0.13],
  thigh_r: [-0.09, 0.92, 0], calf_r: [-0.09, 0.5, 0.01], foot_r: [-0.09, 0.07, 0], ball_r: [-0.09, 0.025, 0.13],
  upperarm_l: [0.18, 1.4, 0], lowerarm_l: [0.2, 1.12, 0], hand_l: [0.21, 0.88, 0], middle_01_l: [0.21, 0.79, 0.01],
  upperarm_r: [-0.18, 1.4, 0], lowerarm_r: [-0.2, 1.12, 0], hand_r: [-0.21, 0.88, 0], middle_01_r: [-0.21, 0.79, 0.01],
};

const joint = (j: Record<string, Vec3>) => (bone: string): Vec3 | null => j[bone] ?? null;

describe('contact proxies (CLIP1, SPEC §41)', () => {
  it('refits radii from the body shape and height', () => {
    const base = proxyRadii(DEFAULT_BODY, 'female');
    expect(proxyRadii({ ...DEFAULT_BODY, weight: 1 }, 'female').glute_l).toBeGreaterThan((base.glute_l ?? 0) * 1.2);
    expect(proxyRadii({ ...DEFAULT_BODY, gluteSize: 1 }, 'female').glute_l).toBeGreaterThan(base.glute_l ?? 0);
    expect(proxyRadii({ ...DEFAULT_BODY, height: 1.1 }, 'female').hand_l).toBeCloseTo((base.hand_l ?? 0) * 1.1);
    expect(proxyRadii({ ...DEFAULT_BODY, chest: 1 }, 'female').bust_l).toBeGreaterThan(base.bust_l ?? 0);
  });

  it('has a bust only on the female body and tags soft and rigid regions', () => {
    expect(proxyRadii(DEFAULT_BODY, 'female').bust_l).toBeDefined();
    expect(proxyRadii(DEFAULT_BODY, 'male').bust_l).toBeUndefined();
    const soft = new Set(PROXY_DEFS.filter((d) => d.soft).map((d) => d.region));
    for (const r of ['glute', 'thigh', 'belly', 'bust', 'upperarm'] as const) expect(soft.has(r)).toBe(true);
    for (const r of ['head', 'hand', 'foot', 'shin', 'forearm'] as const) expect(soft.has(r)).toBe(false);
  });

  it('places glutes behind the hips and the bust in front of the chest', () => {
    const proxies = buildProxies(joint(STANDING), proxyRadii(DEFAULT_BODY, 'female'));
    const byId = new Map(proxies.map((p) => [p.id, p]));
    expect(byId.get('glute_l')?.a[2]).toBeLessThan(-0.04);
    expect(byId.get('bust_l')?.a[2]).toBeGreaterThan(0.05);
    expect(byId.get('bust_l')?.a[0]).toBeGreaterThan(0);
    expect(byId.get('bust_r')?.a[0]).toBeLessThan(0);
    // Standing feet rest on the floor within the contact tolerance.
    const foot = byId.get('foot_l');
    expect(foot).toBeDefined();
    if (foot) expect(segmentVsPlane(foot, [0, 0, 0], [0, 1, 0])?.depth ?? 0).toBeLessThan(CONTACT_TOLERANCE);
  });
});

describe('penetration depth and normal per shape pair', () => {
  it('sphere against sphere', () => {
    const pen = segmentVsSegment({ a: [0, 0, 0], b: [0, 0, 0], radius: 0.1 }, { a: [0.15, 0, 0], b: [0.15, 0, 0], radius: 0.1 });
    expect(pen?.depth).toBeCloseTo(0.05);
    expect(pen?.normal[0]).toBeCloseTo(-1);
    expect(pen?.point[0]).toBeCloseTo(0.1);
  });

  it('capsule against crossing capsule, and no contact when apart', () => {
    const pen = segmentVsSegment({ a: [-1, 0, 0], b: [1, 0, 0], radius: 0.05 }, { a: [0.5, 0.08, -1], b: [0.5, 0.08, 1], radius: 0.05 });
    expect(pen?.depth).toBeCloseTo(0.02);
    expect(pen?.normal[1]).toBeCloseTo(-1);
    expect(pen?.along).toBeCloseTo(0.75);
    expect(segmentVsSegment({ a: [0, 0, 0], b: [1, 0, 0], radius: 0.05 }, { a: [0, 1, 0], b: [1, 1, 0], radius: 0.05 })).toBeNull();
  });

  it('capsule against a plane, with the lowest end and an extent', () => {
    const pen = segmentVsPlane({ a: [0, 0.03, 0], b: [0, 0.5, 0], radius: 0.05 }, [0, 0, 0], [0, 1, 0]);
    expect(pen?.depth).toBeCloseTo(0.02);
    expect(pen?.along).toBe(0);
    expect(pen?.normal).toEqual([0, 1, 0]);
    expect(segmentVsPlane({ a: [3, 0.03, 0], b: [3, 0.5, 0], radius: 0.05 }, [0, 0, 0], [0, 1, 0], 0.5)).toBeNull();
  });
});

describe('soft contact split', () => {
  it('soft against soft compresses both, soft against rigid only the soft side', () => {
    expect(softSplit(true, true, 0.03, true)).toEqual({ self: 0.015, other: 0.015, absorbed: true });
    expect(softSplit(true, false, 0.02, true)).toEqual({ self: 0.02, other: 0, absorbed: true });
    expect(softSplit(false, true, 0.02, true)).toEqual({ self: 0, other: 0.02, absorbed: true });
    expect(softSplit(false, false, 0.02, true).absorbed).toBe(false);
  });

  it('deep overlaps and obstacles the flesh does not press are not absorbed', () => {
    expect(softSplit(true, true, SOFT_SOFT_LIMIT + 0.01, true).absorbed).toBe(false);
    expect(softSplit(true, false, SOFT_RIGID_LIMIT + 0.01, true).absorbed).toBe(false);
    expect(softSplit(true, false, 0.01, false).absorbed).toBe(false);
  });
});

describe('limb IK onto a surface', () => {
  it('finds the smallest move that clears one or two planes', () => {
    expect(resolveDelta([{ normal: [0, 1, 0], depth: 0.03 }])).toEqual([0, 0.03, 0]);
    const d = resolveDelta([{ normal: [0, 1, 0], depth: 0.03 }, { normal: [1, 0, 0], depth: 0.02 }]);
    expect(d[0]).toBeCloseTo(0.02);
    expect(d[1]).toBeCloseTo(0.03);
  });

  it('projects the IK target onto the surface plus a margin', () => {
    const t = projectTarget([0, 0.5, 0], [0, 0.03, 0], 0.004);
    expect(t[1]).toBeCloseTo(0.534);
  });

  it('turns a two-bone chain so its end reaches the target', () => {
    const root = new Bone();
    const upper = new Bone();
    const lower = new Bone();
    const end = new Bone();
    root.add(upper);
    upper.add(lower);
    lower.add(end);
    upper.position.set(0, 1, 0);
    lower.position.set(0, -0.45, 0.02);
    end.position.set(0, -0.45, -0.02);
    root.updateMatrixWorld(true);
    const at = (b: Bone): Vec3 => {
      const v = b.getWorldPosition(new Vector3());
      return [v.x, v.y, v.z];
    };
    const pose: ChainPose = {
      upper: at(upper), middle: at(lower), end: at(end),
      upperParent: quat(root.getWorldQuaternion(upper.quaternion.clone())), upperWorld: quat(upper.getWorldQuaternion(upper.quaternion.clone())),
    };
    const target: Vec3 = [0, 0.115, 0.02];
    const r = chainOffsets(pose, target);
    upper.quaternion.premultiply(quatOfRotVec(r.upper));
    lower.quaternion.premultiply(quatOfRotVec(r.lower));
    root.updateMatrixWorld(true);
    const reached = at(end);
    expect(Math.hypot(reached[0] - target[0], reached[1] - target[1], reached[2] - target[2])).toBeLessThan(0.01);
    expect(r.capped).toBe(false);
  });
});

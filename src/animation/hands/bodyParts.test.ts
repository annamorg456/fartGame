// Follow-up #45 (SPEC §49.3): hands on another body: the goal on the named landmark with its skin normal, the standoff,
// the wrists grabbed from the reaching side, the keyed 'body' target's gate, and the shoulder rest left as it was.
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BODY } from '../../character/body/params.ts';
import { proxyRadii } from '../../interaction/contacts/proxies.ts';
import { limbsOf } from '../limbs.ts';
import { landmark, type LandmarkBody, type PosedBones } from '../reach/landmarks.ts';
import { PART_STANDOFF, partGoal, STANDOFF_RANGE, standoffPoint } from './bodyParts.ts';
import { chooseHandTarget, type HandRestKey, REACH_FRACTION, REST_MOVE_S, restAt } from './targets.ts';

/** A standing body facing +Z at rest (character axes = world), arms hanging. */
const JOINTS: Record<string, [number, number, number]> = {
  pelvis: [0, 1, 0], spine_01: [0, 1.1, 0], spine_02: [0, 1.22, 0], spine_03: [0, 1.34, 0], neck_01: [0, 1.5, 0], head: [0, 1.6, 0],
  upperarm_l: [0.18, 1.45, 0], lowerarm_l: [0.2, 1.17, 0], hand_l: [0.21, 0.92, 0], middle_01_l: [0.215, 0.83, 0.01],
  upperarm_r: [-0.18, 1.45, 0], lowerarm_r: [-0.2, 1.17, 0], hand_r: [-0.21, 0.92, 0], middle_01_r: [-0.215, 0.83, 0.01],
};
const pose: PosedBones = { pos: (b) => (JOINTS[b] ? new Vector3(...JOINTS[b]) : undefined), rot: () => new Quaternion() };
const body: LandmarkBody = {
  sex: 'male', radii: proxyRadii(DEFAULT_BODY, 'male'), restRotations: new Map(), palm: { l: new Vector3(-1, 0, 0), r: new Vector3(1, 0, 0) },
};
const front = new Vector3(0, 1.4, 0.6);

describe('body part goals (follow-up #45)', () => {
  it('puts the goal on the landmark with the skin normal there', () => {
    const nose = partGoal(body, pose, 'nose', front);
    expect(nose?.point.distanceTo(landmark(body, pose, 'nose').point)).toBeLessThan(1e-9);
    expect(nose?.normal.z).toBeGreaterThan(0.99);
    const crown = partGoal(body, pose, 'head', front);
    expect(crown?.point.distanceTo(landmark(body, pose, 'crown').point)).toBeLessThan(1e-9);
    expect(crown?.normal.y).toBeGreaterThan(0.99);
    const cheek = partGoal(body, pose, 'cheek_l', front);
    expect(cheek?.point.x).toBeGreaterThan(0.03);
    expect(cheek?.point.z).toBeGreaterThan(0.06);
    expect(cheek?.normal.x).toBeGreaterThan(0.3);
    expect(cheek?.normal.z).toBeGreaterThan(0.6);
    expect(partGoal(body, pose, 'shoulder_r', front)?.normal.y).toBeGreaterThan(0.99);
    expect(partGoal(body, pose, 'chest', front)?.normal.z).toBeGreaterThan(0.99);
    for (const part of ['mouth', 'chin', 'forehead', 'ear_l', 'ear_r', 'belly'] as const) expect(partGoal(body, pose, part, front)).not.toBeNull();
  });

  it('stands the contact off along the normal by 1.5 to 3 cm', () => {
    const g = partGoal(body, pose, 'mouth', front);
    if (!g) throw new Error('no mouth');
    const p = standoffPoint(g, PART_STANDOFF.palm);
    expect(p.distanceTo(g.point)).toBeCloseTo(PART_STANDOFF.palm, 9);
    expect(p.clone().sub(g.point).normalize().dot(g.normal)).toBeCloseTo(1, 9);
    expect(standoffPoint(g, 0.2).distanceTo(g.point)).toBeCloseTo(STANDOFF_RANGE[1], 9);
    expect(standoffPoint(g, 0).distanceTo(g.point)).toBeCloseTo(STANDOFF_RANGE[0], 9);
    expect(standoffPoint(g, PART_STANDOFF.tip, 1.1).distanceTo(g.point)).toBeCloseTo(PART_STANDOFF.tip * 1.1, 9);
  });

  it('grabs a wrist on the side facing the reaching shoulder', () => {
    const fromFront = partGoal(body, pose, 'hand_l', new Vector3(0.2, 1.0, 0.6));
    const fromSide = partGoal(body, pose, 'hand_l', new Vector3(0.8, 1.0, 0));
    if (!fromFront || !fromSide) throw new Error('no wrist');
    expect(fromFront.normal.z).toBeGreaterThan(0.95);
    expect(fromSide.normal.x).toBeGreaterThan(0.95);
    // On the wrist's skin: the forearm radius (× 0.75) from its axis, just above the wrist joint.
    const axisPoint = new Vector3(...JOINTS.hand_l!).lerp(new Vector3(...JOINTS.lowerarm_l!), 0.1);
    expect(fromFront.point.distanceTo(axisPoint)).toBeCloseTo((body.radii.forearm_l ?? 0) * 0.75, 6);
  });
});

describe('keyed rests on a body part (follow-up #45)', () => {
  it('takes a part like a shoulder: before anything else, past the move limit, within the reach gate', () => {
    const base = { side: 'r' as const, shoulder: [0, 1.4, 0] as [number, number, number], wrist: [0, 0.9, 0] as [number, number, number], reach: 0.55, maxMove: 0.1 };
    const near = { kind: 'body' as const, point: [0, 1.4, 0.45] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
    const table = { kind: 'table' as const, point: [0, 0.9, 0.05] as [number, number, number], normal: [0, 1, 0] as [number, number, number] };
    expect(chooseHandTarget({ ...base, candidates: [table, near] })).toBe(near);
    const far = { ...near, point: [0, 1.4, 0.55 * REACH_FRACTION + 0.01] as [number, number, number] };
    expect(chooseHandTarget({ ...base, candidates: [far] })).toBeNull();
  });

  it('leaves the shoulder rest as it was and blends between parts', () => {
    const shoulder: HandRestKey[] = [{ t: 1, hand: 'r', target: { id: 'm', side: 'l' } }];
    const half = restAt(shoulder, 'r', 1 + REST_MOVE_S / 2);
    expect(Object.keys(half)).toEqual(['target', 'weight']);
    expect(half.target).toEqual({ id: 'm', side: 'l' });
    expect(half.weight).toBeCloseTo(0.5, 9);
    expect(restAt(shoulder, 'r', 5)).toEqual({ target: { id: 'm', side: 'l' }, weight: 1 });
    const dab: HandRestKey[] = [
      { t: 1, hand: 'r', target: { id: 'm', side: 'l', part: 'mouth' } }, { t: 2, hand: 'r', target: { id: 'm', side: 'l', part: 'chin' } },
    ];
    const mid = restAt(dab, 'r', 2 + REST_MOVE_S / 2);
    expect(mid.target?.part).toBe('chin');
    expect(mid.from?.part).toBe('mouth');
    expect(mid.weight).toBe(1);
    expect(mid.blend).toBeCloseTo(0.5, 9);
  });

  it('keeps known parts in the settings and drops unknown ones', () => {
    const limbs = limbsOf({
      limbs: {
        rests: [
          { t: 1, hand: 'l', target: { id: 'm', side: 'l', part: 'hand_r' } },
          { t: 2, hand: 'l', target: { id: 'm', side: 'l', part: 'elbow' as never } },
        ],
      },
    });
    expect(limbs.rests.map((k) => k.target?.part)).toEqual(['hand_r', undefined]);
    expect(limbs.rests[1]?.target).toEqual({ id: 'm', side: 'l' });
  });
});

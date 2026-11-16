// Follow-up #44: fidgets only over the bases they were authored on and where the place allows them (armrests, a head
// inside a box), the head kept within its box, and the lying idle shift as a roll about the body's long axis.
import { Bone, Quaternion, Skeleton, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { applyCarried } from '../tweaks/carried.ts';
import { idleLife, type LifePosture, LYING_SHIFT_LIFT } from './idle.ts';
import { type FidgetPlace, FIDGETS, fidgetFits, OPEN_PLACE, scheduleFidgets } from './pool.ts';
import { BOXED_HEAD_YAW, EMPTY_LIFE_PLAN, LifeRig, lyingOnSide } from './rig.ts';
import { DEFAULT_LIFE } from './settings.ts';

/** The fidgets scheduled over 10 minutes of one base clip (every clip installed). */
function fidgetsOver(clipId: string, posture: LifePosture, place?: FidgetPlace): string[] {
  return scheduleFidgets({
    seed: 7, liveliness: 1, horizon: 600, postures: [{ start: 0, end: 600, posture, clipId }], busy: [], clipFor: (d) => d.clips[0]!,
    ...(place ? { placeAt: () => place } : {}),
  }).map((f) => f.fidget);
}

const def = (id: string) => FIDGETS.find((d) => d.id === id)!;

describe('fidget gating', () => {
  it('leans on an armrest only where the seat has one on that side', () => {
    expect(fidgetFits(def('sit_lean_armrest'), OPEN_PLACE)).toBe(false);
    expect(fidgetFits(def('sit_lean_armrest'), { armrests: ['r'], headInside: false })).toBe(true);
    expect(fidgetFits(def('sit_lean_armrest_l'), { armrests: ['r'], headInside: false })).toBe(false);
    const lid = fidgetsOver('clip.sit_couch', 'sit');
    expect(lid.length).toBeGreaterThan(5);
    expect(lid.some((f) => f.startsWith('sit_lean_armrest'))).toBe(false);
    const couchEnd = fidgetsOver('clip.sit_couch', 'sit', { armrests: ['r'], headInside: false });
    expect(couchEnd).toContain('sit_lean_armrest');
    expect(couchEnd).not.toContain('sit_lean_armrest_l');
  });

  it('plays the seated fidgets on chair-height sits only, the lying ones over lying on the back only', () => {
    const arms: FidgetPlace = { armrests: ['l', 'r'], headInside: false };
    for (const base of ['clip.sit_floor', 'clip.sit_legs_dangling', 'clip.sit_cross_legged', 'clip.fallen_sit_dazed']) {
      expect(fidgetsOver(base, 'sit', arms)).toEqual([]);
    }
    expect(fidgetsOver('clip.typing', 'sit', arms)).toContain('sit_rub_knees');
    expect(fidgetsOver('clip.lie_back', 'lie')).toContain('lie_turn_head');
    expect(fidgetsOver('clip.cov_snore', 'lie')).toContain('lie_scratch');
    for (const base of ['clip.lay_front', 'clip.lie_side', 'clip.bed_lie_l_back', 'clip.fallen_face_plant', 'clip.cov_squirm']) {
      expect(fidgetsOver(base, 'lie')).toEqual([]);
    }
  });

  it('never turns the head or reaches for the face with the head inside a box', () => {
    const boxed = fidgetsOver('clip.lie_back', 'lie', { armrests: [], headInside: true });
    expect(boxed.length).toBeGreaterThan(3);
    expect(boxed.every((f) => f === 'lie_scratch')).toBe(true);
    for (const id of ['rub_nose', 'scratch_head', 'adjust_hair', 'sit_rub_nose', 'lie_turn_head']) {
      expect(fidgetFits(def(id), { armrests: [], headInside: true })).toBe(false);
    }
  });
});

describe('head inside a head box', () => {
  it('keeps a speaker look within BOXED_HEAD_YAW of the chest while the head is in the box', () => {
    const turn = (headInside: boolean): number => {
      const chest = new Bone();
      chest.name = 'spine_03';
      const neck = new Bone();
      neck.name = 'neck_01';
      neck.position.set(0, 0.2, 0);
      const head = new Bone();
      head.name = 'head';
      head.position.set(0, 0.1, 0);
      chest.add(neck);
      neck.add(head);
      chest.updateMatrixWorld(true);
      const rest = new Map([['spine_03', new Quaternion()], ['neck_01', new Quaternion()], ['head', new Quaternion()]]);
      const life = new LifeRig(new Skeleton([chest, neck, head]), rest, 3, null);
      life.setSettings({ ...DEFAULT_LIFE, gaze: false, speakers: true });
      life.setPlan({ ...EMPTY_LIFE_PLAN, speakers: [{ id: 'b', start: 0, end: 10 }], ...(headInside ? { headInside: [{ start: 0, end: 10 }] } : {}) },
        (_id, out) => out.set(2, 0.3, 0.1));
      life.applyGaze(5, { look: null, talking: false, embarrassed: 0 });
      const dir = new Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new Quaternion()));
      return (Math.atan2(dir.x, dir.z) * 180) / Math.PI;
    };
    expect(Math.abs(turn(false))).toBeGreaterThan(40);
    expect(Math.abs(turn(true))).toBeLessThanOrEqual(BOXED_HEAD_YAW + 0.5);
  });
});

describe('lying idle shift', () => {
  /** A time with a full lying shift (the pelvis roll near its peak). */
  function shiftTime(seed: number): number {
    for (let t = 0; t < 300; t += 0.25) {
      const pelvis = idleLife({ seed, t, liveliness: 0.5, posture: 'lie', weight: 1 }).bones.find(([b]) => b === 'pelvis');
      if (pelvis && Math.abs(pelvis[1][1]) > 2.5) return t;
    }
    return -1;
  }

  it('rolls about the long axis (carried Y), rising a little on the back or front, not on the side', () => {
    const t = shiftTime(11);
    expect(t).toBeGreaterThanOrEqual(0);
    const frame = idleLife({ seed: 11, t, liveliness: 0.5, posture: 'lie', weight: 1 });
    for (const [bone, d] of frame.bones) if (['pelvis', 'spine_01', 'spine_02', 'spine_03'].includes(bone)) expect(d[2]).toBe(0);
    expect(frame.pelvis[1]).toBeGreaterThan(LYING_SHIFT_LIFT * 0.8);
    expect(idleLife({ seed: 11, t, liveliness: 0.5, posture: 'lie', weight: 1, onSide: true }).pelvis[1]).toBe(0);
  });

  it('keeps the neck of a body on its back in place (a head through a notch stays put)', () => {
    // A supine chain: the pelvis turned onto its back, the spine, chest and neck along its long axis (rest = identity).
    const names = ['pelvis', 'spine_02', 'spine_03', 'neck_01', 'head'] as const;
    const bones = new Map(names.map((n) => {
      const b = new Bone();
      b.name = n;
      return [n, b];
    }));
    const rest = new Map(names.map((n) => [n, new Quaternion()]));
    const pelvis = bones.get('pelvis')!;
    pelvis.position.set(0, 0.12, 0);
    pelvis.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
    names.slice(1).forEach((n, i) => {
      bones.get(n)!.position.set(0, [0.25, 0.15, 0.2, 0.1][i]!, 0);
      bones.get(names[i]!)!.add(bones.get(n)!);
    });
    expect(lyingOnSide(pelvis, rest.get('pelvis'))).toBe(false);
    const neck0 = bones.get('neck_01')!.getWorldPosition(new Vector3());
    const frame = idleLife({ seed: 11, t: shiftTime(11), liveliness: 0.5, posture: 'lie', weight: 1 });
    for (const [name, d] of frame.bones) {
      const bone = bones.get(name as (typeof names)[number]);
      if (bone) applyCarried(bone.quaternion, rest.get(name as (typeof names)[number]), d);
    }
    pelvis.updateMatrixWorld(true);
    expect(Math.abs(bones.get('neck_01')!.getWorldPosition(new Vector3()).x - neck0.x)).toBeLessThan(0.01);
    // Turned onto its side (the forward axis level), the same pelvis reads as lying on the side.
    pelvis.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2));
    expect(lyingOnSide(pelvis, rest.get('pelvis'))).toBe(true);
  });
});

import { Euler, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { forearmStruggle, STRUGGLE_BONE_NAMES, struggleRotations } from './struggle.ts';

const DEG = Math.PI / 180;
const quat = (e: readonly [number, number, number]): Quaternion => new Quaternion().setFromEuler(new Euler(e[0] * DEG, e[1] * DEG, e[2] * DEG, 'XYZ'));
/** The left elbow hinge in the rest-global axes (the forearm's rest local X), the right one mirrored. */
const HINGE = { l: new Vector3(-0.742, -0.667, 0.048).normalize(), r: new Vector3(-0.742, 0.667, -0.048).normalize() };
/** Signed angle (degrees) of a rotation about an axis (its twist part). */
function about(q: Quaternion, axis: Vector3): number {
  const p = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  return (2 * Math.atan2(p, q.w)) / DEG;
}

function sample(posture: string | undefined, fn: (bone: string, e: [number, number, number]) => void): void {
  for (let seed = 1; seed <= 5; seed++) {
    for (let t = 0; t < 12; t += 0.07) for (const [bone, e] of struggleRotations(t, seed, 1, posture)) fn(bone, e);
  }
}

describe('S3 struggle within the joints (follow-up #45)', () => {
  it('a forearm flexes about its own hinge only', () => {
    for (const side of ['l', 'r'] as const) {
      for (const flex of [0, 10, 28]) {
        const q = quat(forearmStruggle(side, flex, 0));
        expect(about(q, HINGE[side])).toBeCloseTo(flex, 6);
        expect(2 * Math.acos(Math.min(1, Math.abs(q.w))) / DEG).toBeCloseTo(flex, 6);
      }
    }
  });

  it('never bends an elbow backward, whatever the posture', () => {
    for (const posture of [undefined, 'stand', 'sit', 'lie_back', 'lie_front', 'lie_side']) {
      sample(posture, (bone, e) => {
        if (!bone.startsWith('lowerarm')) return;
        expect(about(quat(e), HINGE[bone.endsWith('_l') ? 'l' : 'r'])).toBeGreaterThan(-1e-6);
      });
    }
  });

  it('swings the upper arms outward more than into the trunk', () => {
    sample('stand', (bone, e) => {
      if (bone === 'upperarm_l') expect(e[2]).toBeGreaterThan(-0.21 * 28);
      if (bone === 'upperarm_r') expect(e[2]).toBeLessThan(0.21 * 28);
    });
  });

  it('on a lying base, the arms and hands swing away from the floor', () => {
    let forward = 0;
    sample('lie_back', (bone, e) => {
      // Face up: an arm swings forward (- X, toward the ceiling) only, a hand flaps the same way.
      if (bone.startsWith('upperarm') || bone.startsWith('hand')) expect(e[0]).toBeLessThanOrEqual(0);
      if (bone.startsWith('upperarm')) forward = Math.min(forward, e[0]);
    });
    expect(forward).toBeLessThan(-15);
    sample('lie_front', (bone, e) => {
      // Face down: no swing out of the floor's plane.
      if (bone.startsWith('upperarm') || bone.startsWith('hand')) expect(Math.abs(e[0])).toBe(0);
    });
  });

  it('moves the same bones as before (the pile anchors stay put)', () => {
    expect(struggleRotations(2, 3, 1, 'lie_back').map(([b]) => b)).toEqual([...STRUGGLE_BONE_NAMES]);
    expect(struggleRotations(2, 3, 0.5, 'sit')).toEqual(struggleRotations(2, 3, 0.5, 'sit'));
  });
});

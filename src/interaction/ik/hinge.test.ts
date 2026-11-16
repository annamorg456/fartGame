import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { restHinge } from './hinge.ts';

const X = new Vector3(1, 0, 0);
const rot = (axis: Vector3, deg: number): Quaternion => new Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);

describe('limb hinge from the rest pose (follow-up #44)', () => {
  const upper = rot(new Vector3(0, 0, 1), 20);
  const a = new Vector3(0, 1.4, 0);
  /** Rest chain: the lower bone turned about its local X by `bend` from the upper's frame; bones point along local −Y. */
  const chain = (bend: number, about = X): { upper: Quaternion; lower: Quaternion; a: Vector3; b: Vector3; c: Vector3 } => {
    const lower = upper.clone().multiply(rot(about, bend));
    const b = a.clone().add(new Vector3(0, -0.28, 0).applyQuaternion(upper));
    const c = b.clone().add(new Vector3(0, -0.25, 0).applyQuaternion(lower));
    return { upper, lower, a, b, c };
  };

  it('is the forearm local X in the upper frame, signed so the rest bend is a positive flexion', () => {
    expect(restHinge(chain(40))!.distanceTo(X)).toBeLessThan(1e-6);
    // A rig that rests bent the other way about its local X flexes about −X.
    expect(restHinge(chain(-40))!.distanceTo(X.clone().negate())).toBeLessThan(1e-6);
  });

  it('gives none for a straight rest limb or a rig that bends about another axis', () => {
    expect(restHinge(chain(0.5))).toBeNull();
    expect(restHinge(chain(40, new Vector3(0, 0, 1)))).toBeNull();
  });
});

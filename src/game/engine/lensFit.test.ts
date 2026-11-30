import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { aboutIt, turnTo } from './lensFit.ts';

describe('the lenses and the fit', () => {
  it('turns a lens that looks at him to where he is now', () => {
    const q = new Quaternion();
    const eye = new Vector3(0, 1, 2);
    turnTo(q, eye, 40, new Vector3(0, 1, 0), new Vector3(0.2, 0.9, 0));
    const ahead = new Vector3(0, 0, -1).applyQuaternion(q);
    expect(ahead.angleTo(new Vector3(0.2, 0.9, 0).sub(eye))).toBeLessThan(1e-3);
  });
  it('leaves a lens that is not about him', () => {
    const q = new Quaternion();
    turnTo(q, new Vector3(0, 1, 2), 40, new Vector3(3, 1, 2), new Vector3(3, 0.8, 2));
    expect(q.equals(new Quaternion())).toBe(true);
    expect(aboutIt(0, 40)).toBe(1);
    expect(aboutIt(45, 40)).toBe(0);
  });
});

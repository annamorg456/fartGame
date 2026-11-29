import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { describe, expect, it } from 'vitest';
import { calmArms, meanRotation } from './walkCalm.ts';

const X = new Vector3(1, 0, 0);
const swingTrack = (name: string, degrees: number): QuaternionKeyframeTrack => {
  const values: number[] = [];
  // A balanced swing (its average is the rest pose): back, middle, forward, middle.
  for (const d of [-degrees, 0, degrees, 0]) {
    const q = new Quaternion().setFromAxisAngle(X, (d * Math.PI) / 180);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new QuaternionKeyframeTrack(name, [0, 0.25, 0.5, 0.75], values);
};
const angleOf = (t: QuaternionKeyframeTrack, i: number): number =>
  (2 * Math.acos(Math.min(1, Math.abs(t.values[i * 4 + 3]!))) * 180) / Math.PI;

describe('the calmer walk (GAME_FEEDBACK 1)', () => {
  it('scales an arm swing around its average and leaves other tracks alone', () => {
    const clip = new AnimationClip('walk', 1, [
      swingTrack('upperarm_l.quaternion', 30), swingTrack('spine_01.quaternion', 30),
      new VectorKeyframeTrack('pelvis.position', [0, 1], [0, 1, 0, 0, 1, 0]),
    ]);
    const calm = calmArms(clip, { upperarm: 0.4 });
    const arm = calm.tracks[0] as QuaternionKeyframeTrack;
    expect(angleOf(arm, 0)).toBeCloseTo(12, 0);
    expect(angleOf(arm, 2)).toBeCloseTo(12, 0);
    expect(angleOf(calm.tracks[1] as QuaternionKeyframeTrack, 0)).toBeCloseTo(30, 0);
    expect(Array.from(calm.tracks[2]!.values)).toEqual(Array.from(clip.tracks[2]!.values));
    // The source clip is not changed.
    expect(angleOf(clip.tracks[0] as QuaternionKeyframeTrack, 0)).toBeCloseTo(30, 0);
  });

  it('averages rotations whatever their sign', () => {
    const q = new Quaternion().setFromAxisAngle(X, 0.3);
    const m = meanRotation([q.x, q.y, q.z, q.w, -q.x, -q.y, -q.z, -q.w]);
    expect(Math.abs(m.dot(q))).toBeCloseTo(1, 5);
  });
});

import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { framePose, worldPose } from './pose.ts';
import { retargetClip } from './retarget.ts';
import type { ClipData, Quat, SkeletonDef } from './types.ts';

const zRot = (deg: number): Quat => {
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (deg * Math.PI) / 180);
  return [q.x, q.y, q.z, q.w];
};

function arm(upperArmRest: Quat, hipsHeight = 1): SkeletonDef {
  return {
    bones: [
      { name: 'hips', parent: null, position: [0, hipsHeight, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
      { name: 'spine', parent: 'hips', position: [0, 0.2, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
      { name: 'upperarm', parent: 'spine', position: [0.1, 0.2, 0], quaternion: upperArmRest, scale: [1, 1, 1] },
      { name: 'forearm', parent: 'upperarm', position: [0.3, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
      { name: 'hand', parent: 'forearm', position: [0.25, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] },
    ],
  };
}

const identityMap = { hips: 'hips', spine: 'spine', upperarm: 'upperarm', forearm: 'forearm', hand: 'hand' };

function clipWith(rotations: Record<string, Quat[]>, hipsPositions?: [number, number, number][]): ClipData {
  const frames = Object.values(rotations)[0]?.length ?? 1;
  const tracks: ClipData['tracks'] = {};
  for (const [bone, list] of Object.entries(rotations)) tracks[bone] = { rotations: new Float32Array(list.flat()) };
  if (hipsPositions) tracks.hips = { ...tracks.hips, positions: new Float32Array(hipsPositions.flat()) };
  return { name: 'test', fps: 30, frames, tracks };
}

function armDirection(skeleton: SkeletonDef, clip: ClipData, frame: number): Vector3 {
  const world = worldPose(skeleton, framePose(skeleton, clip, frame));
  return world.positions.get('forearm')!.clone().sub(world.positions.get('upperarm')!).normalize();
}

describe('retargetClip', () => {
  it('is the identity when source and target skeletons are the same', () => {
    const skeleton = arm([0, 0, 0, 1]);
    const clip = clipWith({ upperarm: [zRot(-30), zRot(-60)], forearm: [zRot(20), zRot(45)] });
    const out = retargetClip(skeleton, skeleton, clip, identityMap, { sourceHips: 'hips', targetHips: 'hips' });
    for (let frame = 0; frame < 2; frame++) {
      expect(armDirection(skeleton, out, frame).distanceTo(armDirection(skeleton, clip, frame))).toBeLessThan(1e-5);
    }
  });

  it('maps a T-pose source onto an A-pose target by absolute direction', () => {
    const source = arm([0, 0, 0, 1]); // arm along +X
    const target = arm(zRot(-45)); // arm 45° down
    const clip = clipWith({ upperarm: [zRot(-90)] }); // source arm straight down
    const out = retargetClip(source, target, clip, identityMap, { sourceHips: 'hips', targetHips: 'hips' });
    const dir = armDirection(target, out, 0);
    expect(dir.x).toBeCloseTo(0, 4);
    expect(dir.y).toBeCloseTo(-1, 4);
  });

  it('transfers absolute poses: a source at its T-pose rest puts the A-pose target into a T-pose', () => {
    const source = arm([0, 0, 0, 1]);
    const target = arm(zRot(-45));
    const out = retargetClip(source, target, clipWith({ upperarm: [[0, 0, 0, 1]] }), identityMap, { sourceHips: 'hips', targetHips: 'hips' });
    const dir = armDirection(target, out, 0);
    expect(dir.x).toBeCloseTo(1, 4);
    expect(dir.y).toBeCloseTo(0, 4);
  });

  it('keepRest bones transfer their rotation from rest instead of copying directions', () => {
    // Same rig, but the target's spine joint sits behind the hips (a backward-leaning hips→spine direction at rest),
    // like the MPFB pelvis: copying the direction would tip the target hips forward.
    const xRot = (deg: number): Quat => {
      const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (deg * Math.PI) / 180);
      return [q.x, q.y, q.z, q.w];
    };
    const source = arm([0, 0, 0, 1]);
    const target: SkeletonDef = { bones: source.bones.map((b) => (b.name === 'spine' ? { ...b, position: [0, 0.2, -0.1] } : b)) };
    const clip = clipWith({ hips: [[0, 0, 0, 1], xRot(10)] });
    const hipsOf = (out: ClipData, f: number): Quaternion => worldPose(target, framePose(target, out, f)).rotations.get('hips')!;
    const copied = retargetClip(source, target, clip, identityMap, { sourceHips: 'hips', targetHips: 'hips' });
    expect(hipsOf(copied, 0).angleTo(new Quaternion())).toBeGreaterThan(0.4); // tipped by the rig difference (~27°)
    const kept = retargetClip(source, target, clip, identityMap, { sourceHips: 'hips', targetHips: 'hips', hints: { keepRest: ['hips'] } });
    expect(hipsOf(kept, 0).angleTo(new Quaternion())).toBeLessThan(1e-5); // source rest → target rest
    expect(hipsOf(kept, 1).angleTo(new Quaternion(...xRot(10)))).toBeLessThan(1e-5); // the same 10° turn
    // Children of a kept bone still align by direction (the arm keeps pointing where the source's does).
    expect(armDirection(target, kept, 1).distanceTo(armDirection(source, clip, 1))).toBeLessThan(1e-5);
  });

  it('scales hips motion by the hip-height ratio', () => {
    const source = arm([0, 0, 0, 1], 1);
    const target = arm([0, 0, 0, 1], 0.9);
    const clip = clipWith({ hips: [[0, 0, 0, 1]] }, [[0, 1.1, 0.2]]);
    const out = retargetClip(source, target, clip, identityMap, { sourceHips: 'hips', targetHips: 'hips' });
    const p = out.tracks.hips!.positions!;
    expect(p[1]).toBeCloseTo(0.9 + 0.1 * 0.9, 5);
    expect(p[2]).toBeCloseTo(0.2 * 0.9, 5);
    const inPlace = retargetClip(source, target, clip, identityMap, { sourceHips: 'hips', targetHips: 'hips', inPlace: true });
    expect(inPlace.tracks.hips!.positions![2]).toBeCloseTo(0, 6);
  });
});

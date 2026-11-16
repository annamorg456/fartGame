import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import type { AssetEntry } from '../../assets/manifest.ts';
import { gripFrame } from '../attach/handSockets.ts';
import { correctiveWeight, resolveCorrectives } from '../correctives/correctives.ts';
import { clampLook, LOOK_PITCH_LIMIT, LOOK_YAW_LIMIT, lookDelta, yawPitch } from '../lookAt/lookAt.ts';
import { clampSpeed, clipTime, ONESHOT_HOLD } from '../mixer/time.ts';
import { carriedDelta } from '../tweaks/carried.ts';
import { tweakRotations } from '../tweaks/tweaks.ts';
import { clipEntries, filterClips } from './catalog.ts';

describe('clip time (SPEC §7.4)', () => {
  it('wraps loops and applies speed and start offset', () => {
    const loop = { kind: 'loop' as const, duration: 2 };
    expect(clipTime(loop, 0, 1, 0)).toBe(0);
    expect(clipTime(loop, 2.5, 1, 0)).toBeCloseTo(0.5);
    expect(clipTime(loop, 1, 2, 0)).toBeCloseTo(0);
    expect(clipTime(loop, 0.25, 1, 0.5)).toBeCloseTo(0.75);
    expect(clipTime(loop, 0, 1, -0.5)).toBeCloseTo(1.5);
  });

  it('holds one-shots at the end, then repeats', () => {
    const shot = { kind: 'oneshot' as const, duration: 2 };
    expect(clipTime(shot, 1, 1, 0)).toBeCloseTo(1);
    expect(clipTime(shot, 2 + ONESHOT_HOLD / 2, 1, 0)).toBeCloseTo(2);
    expect(clipTime(shot, 2 + ONESHOT_HOLD + 0.5, 1, 0)).toBeCloseTo(0.5);
  });

  it('characters with different offsets are out of sync', () => {
    const idle = { kind: 'loop' as const, duration: 2.5 };
    expect(clipTime(idle, 3, 1, 0)).not.toBeCloseTo(clipTime(idle, 3, 1, 1.3));
  });

  it('clamps speed to 0.25–2', () => {
    expect(clampSpeed(5)).toBe(2);
    expect(clampSpeed(0)).toBe(0.25);
    expect(clampSpeed(Number.NaN)).toBe(1);
  });
});

describe('body-aware correctives (SPEC §7.5)', () => {
  it('weights by the max of the weighted body params, heavier only', () => {
    expect(correctiveWeight({ weight: 1, chest: 0.5 }, { weight: 0.4, chest: 1 })).toBeCloseTo(0.5);
    expect(correctiveWeight({ weight: 1 }, { weight: -1 })).toBe(0);
    expect(correctiveWeight({ weight: 2 }, { weight: 1 })).toBe(1);
  });

  it('scales the rotation and drops zero weights', () => {
    const list = [{ bone: 'upperarm_l', rotation: [0, 0, 10] as [number, number, number], params: { weight: 1 } }];
    expect(resolveCorrectives(list, { weight: 0.5 })).toEqual([['upperarm_l', [0, 0, 5]]]);
    expect(resolveCorrectives(list, { weight: 0 })).toEqual([]);
  });
});

describe('tweaks', () => {
  it('spreads the torso twist over three spine bones and clamps', () => {
    const r = tweakRotations({ torsoTwist: 60, headTilt: -5 });
    expect(r.filter(([b]) => b.startsWith('spine'))).toHaveLength(3);
    expect(r[0]?.[1][1]).toBeCloseTo(10);
    expect(r.find(([b]) => b === 'head')?.[1]).toEqual([0, 0, -5]);
  });

  it('a carried delta applies the rotation around rest-global axes: rest · d = R · rest', () => {
    const rest = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.7);
    const lhs = rest.clone().multiply(carriedDelta(rest, [0, 30, 0]));
    const rhs = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 6).multiply(rest);
    expect(Math.abs(lhs.dot(rhs))).toBeCloseTo(1);
  });
});

describe('look-at (SPEC §7.4)', () => {
  it('measures yaw to the left and pitch down', () => {
    expect(yawPitch(new Vector3(1, 0, 1)).yaw).toBeCloseTo(45);
    expect(yawPitch(new Vector3(0, -1, 1)).pitch).toBeCloseTo(45);
  });

  it('clamps to ±70° yaw and ±35° pitch', () => {
    expect(clampLook({ yaw: 120, pitch: -80 })).toEqual({ yaw: LOOK_YAW_LIMIT, pitch: -LOOK_PITCH_LIMIT });
  });

  it('turns from the current head direction toward the target, in the chest frame', () => {
    const identity = new Quaternion();
    const d = lookDelta(identity, identity, new Vector3(0, 1.6, 0), new Vector3(1, 1.6, 1));
    expect(d?.yaw).toBeCloseTo(45);
    expect(d?.pitch).toBeCloseTo(0);
    // A target behind the character is clamped.
    expect(lookDelta(identity, identity, new Vector3(0, 1.6, 0), new Vector3(0.1, 1.6, -1))?.yaw).toBeCloseTo(LOOK_YAW_LIMIT);
    // A head already turned 30° to the left only needs the rest of the turn.
    const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 6);
    expect(lookDelta(identity, turned, new Vector3(), new Vector3(1, 0, 1))?.yaw).toBeCloseTo(15);
  });
});

describe('hand sockets', () => {
  it('builds an orthonormal right-handed grip frame with +Z out of the palm', () => {
    const m = gripFrame(new Vector3(0.433, 1.005, 0.166), new Vector3(0.474, 0.954, 0.234), new Vector3(0.459, 0.964, 0.252),
      new Vector3(0.482, 0.94, 0.2), 'l', 'phone');
    const x = new Vector3();
    const y = new Vector3();
    const z = new Vector3();
    m.extractBasis(x, y, z);
    expect(x.length()).toBeCloseTo(1);
    expect(x.dot(y)).toBeCloseTo(0);
    expect(x.clone().cross(y).dot(z)).toBeCloseTo(1);
    // The left palm faces the body (−X) in the A-pose rest.
    expect(z.x).toBeLessThan(0);
  });
});

describe('clip catalog', () => {
  const entry = (id: string, kind: 'pose' | 'loop' | 'oneshot' | 'overlay', order: number): AssetEntry => ({
    id, type: 'clip', name: id, tags: [], files: { female: 'a', male: 'b' }, thumbnail: null,
    license: { spdx: 'CC0-1.0', source: 'test' }, stats: { triangles: 0, bytes: 0 },
    clip: { kind, duration: 1, order, posture: 'stand', layerHint: 'base', compatibleBases: ['stand'], markers: [] },
  });

  it('sorts by order, hides overlays and filters by kind', () => {
    const clips = clipEntries([entry('clip.b', 'loop', 2), entry('clip.a', 'pose', 1), entry('clip.grip', 'overlay', 3)]);
    expect(clips.map((c) => c.id)).toEqual(['clip.a', 'clip.b']);
    expect(filterClips(clips, 'loop').map((c) => c.id)).toEqual(['clip.b']);
  });
});

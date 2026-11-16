import { describe, expect, it } from 'vitest';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import { creaseWeights, CREASE_ZONES } from '../materials/skinWrinkles.ts';
import { breathDepth, breathOffsets, breathPhase, breathRate, breathWave, restRate } from './breathing.ts';
import { Rbf, rotvecOfMatrix, rotvecOfQuat } from './correctives.ts';
import { blendDq, dqFromMatrix, dqsPoint, dqTransform, lbsPoint, quatFromMatrix, skinPoint } from './dqs.ts';
import { flexLevels, flexOffsets, NEUTRAL_ANGLES } from './flex.ts';
import { livingIndex } from './livingRegions.ts';
import { afterRelease, paleWhilePressed, PressureHistory } from './pressure.ts';

type V3 = [number, number, number];

/** Column-major 4×4: rotation about X by `a` (rad) with a uniform scale, then a translation. */
function rotX(a: number, t: V3 = [0, 0, 0], s = 1): number[] {
  const c = Math.cos(a) * s;
  const n = Math.sin(a) * s;
  return [s, 0, 0, 0, 0, c, n, 0, 0, -n, c, 0, t[0], t[1], t[2], 1];
}
const IDENTITY = rotX(0);
const close = (a: readonly number[], b: readonly number[], digits = 5): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

describe('dual-quaternion skinning (FLESH2)', () => {
  it('reproduces a single bone exactly, with its scale', () => {
    const m = rotX(0.7, [0.1, -0.2, 0.3], 1.2);
    const p: V3 = [0.05, 0.4, -0.1];
    close(dqsPoint([m], [1], p), lbsPoint([m], [1], p));
  });

  it('round-trips rotation matrices through quaternions', () => {
    for (const a of [0.1, 1.5, 3.0]) {
      const q = quatFromMatrix(rotX(a));
      expect(Math.abs(q[0])).toBeCloseTo(Math.abs(Math.sin(a / 2)), 6);
      close(rotvecOfMatrix(rotX(a)), [a, 0, 0]);
    }
  });

  it('keeps volume on a 90° twist where linear skinning collapses', () => {
    // A point 5 cm from the twist axis (X), weighted halfway between an unturned and a turned bone.
    const p: V3 = [0, 0.05, 0];
    const mats = [IDENTITY, rotX(Math.PI / 2)];
    const lbs = lbsPoint(mats, [0.5, 0.5], p);
    const dqs = dqsPoint(mats, [0.5, 0.5], p);
    expect(Math.hypot(lbs[1], lbs[2])).toBeLessThan(0.0365);
    expect(Math.hypot(dqs[1], dqs[2])).toBeCloseTo(0.05, 6);
  });

  it('blends linear and dual-quaternion skinning per vertex', () => {
    const p: V3 = [0, 0.05, 0];
    const mats = [IDENTITY, rotX(Math.PI / 2)];
    close(skinPoint(mats, [0.5, 0.5], p, 0), lbsPoint(mats, [0.5, 0.5], p));
    close(skinPoint(mats, [0.5, 0.5], p, 1), dqsPoint(mats, [0.5, 0.5], p));
  });

  it('takes the short way between antipodal quaternions', () => {
    const a = dqFromMatrix(IDENTITY).dq;
    const b = dqFromMatrix(IDENTITY).dq;
    const flipped = { real: b.real.map((v) => -v) as typeof b.real, dual: b.dual.map((v) => -v) as typeof b.dual };
    close(dqTransform(blendDq([a, flipped], [0.5, 0.5]), [1, 2, 3]), [1, 2, 3]);
  });
});

describe('corrective weights (RBF)', () => {
  const samples: V3[] = [[1, 0, 0], [1.8, 0, 0], [0, 1.2, 0]];
  const rbf = new Rbf(samples);

  it('gives each sample exactly its own shape and nothing at rest', () => {
    samples.forEach((s, i) => {
      rbf.weights(s).forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 3));
    });
    rbf.weights([0, 0, 0]).forEach((v) => expect(v).toBeCloseTo(0, 3));
  });

  it('blends between rest and a sample and holds beyond the farthest one', () => {
    const half = rbf.weights([0.5, 0, 0])[0]!;
    expect(half).toBeGreaterThan(0.1);
    expect(half).toBeLessThan(0.9);
    expect(rbf.weights([2.5, 0, 0])[1]).toBeGreaterThan(0.95);
  });

  it('measures rotation vectors the short way', () => {
    close(rotvecOfQuat([0, 0, Math.sin(0.4), Math.cos(0.4)]), [0, 0, 0.8]);
    close(rotvecOfQuat([0, 0, -Math.sin(0.4), -Math.cos(0.4)]), [0, 0, 0.8]);
  });
});

const block = (clipId: string, start: number, length: number): ClipBlock => ({ id: clipId, clipId, start, length, speed: 1, offset: 0, weight: 1 }) as unknown as ClipBlock;

describe('breathing (FLESH2)', () => {
  const rest = { blocks: [], poseClipId: 'clip.idle', seed: 7 };

  it('rests at 12–16 breaths per minute, seeded per character', () => {
    for (let seed = 0; seed < 20; seed++) {
      const r = restRate(seed);
      expect(r).toBeGreaterThanOrEqual(12);
      expect(r).toBeLessThanOrEqual(16);
    }
    expect(breathRate(10, rest)).toBe(restRate(7));
  });

  it('is faster after a run and recovers', () => {
    const run = { ...rest, blocks: [block('clip.run_loop', 2, 6)] };
    expect(breathRate(1, run)).toBeCloseTo(restRate(7), 6);
    expect(breathRate(8, run)).toBeGreaterThan(restRate(7) + 10);
    expect(breathRate(14, run)).toBeLessThan(breathRate(9, run));
    expect(breathRate(60, run)).toBeLessThan(restRate(7) + 0.1);
    expect(breathDepth(8.5, run)).toBeGreaterThan(1.5);
  });

  it('has a phase that is the integral of the rate (stateless, scrub-safe)', () => {
    const run = { ...rest, blocks: [block('clip.run_loop', 2, 6), block('clip.laugh', 12, 3)] };
    for (const t of [1, 5, 9, 13, 20]) {
      const h = 1e-3;
      const slope = ((breathPhase(t + h, run) - breathPhase(t - h, run)) / (2 * h)) * 60;
      expect(slope).toBeCloseTo(breathRate(t, run), 2);
    }
  });

  it('inhales and exhales between 0 and 1 and scales with the amount', () => {
    for (let x = 0; x < 1; x += 0.05) {
      expect(breathWave(x)).toBeGreaterThanOrEqual(0);
      expect(breathWave(x)).toBeLessThanOrEqual(1);
    }
    expect(breathWave(0.4)).toBeCloseTo(1, 6);
    expect(breathOffsets(3, rest, {}, 0).chest).toBe(0);
    expect(breathOffsets(3, rest, {}, 1).chest).toBeGreaterThanOrEqual(0);
  });
});

describe('pressure marks (FLESH2)', () => {
  it('blanches while pressed and flushes pink after release, fading within about 3 s', () => {
    expect(paleWhilePressed(0, 0.02)).toBe(0);
    expect(paleWhilePressed(1, 0.02)).toBeCloseTo(1, 6);
    const peak = Math.max(...[0.2, 0.3, 0.5, 0.8].map((t) => afterRelease(t, 3, 0.02).pink));
    expect(peak).toBeGreaterThan(0.4);
    expect(afterRelease(0.3, 3, 0.02).pale).toBeLessThan(0.1);
    expect(afterRelease(3, 3, 0.02).pink).toBeLessThan(0.05);
    expect(afterRelease(1, 0.1, 0.02).pink).toBeLessThan(afterRelease(1, 3, 0.02).pink);
  });

  it('turns a recorded press into a fading mark after release', () => {
    const history = new PressureHistory();
    const imprint = { key: 'surface|pelvis', bone: 0, local: [0, 0, 0] as V3, radius: 0.1, depth: 0.02 };
    for (let i = 0; i <= 30; i++) history.record(i / 10, [imprint]);
    expect(history.marks(3)[0]!.pale).toBeGreaterThan(0.9);
    for (let i = 31; i <= 40; i++) history.record(i / 10, []);
    expect(history.marks(4)[0]!.pink).toBeGreaterThan(0.1);
    for (let i = 41; i <= 75; i++) history.record(i / 10, []);
    expect(history.marks(7.5).length).toBe(0);
  });
});

describe('muscle flex and creases (FLESH2)', () => {
  it('bulges the biceps with the elbow bend, scaled by Muscle', () => {
    const bent = { ...NEUTRAL_ANGLES, elbow: [2.2, 0.3] as [number, number] };
    const ctx = { support: 1, tension: 0, rising: 0 };
    expect(flexLevels(bent, ctx).biceps_l).toBeGreaterThan(0.6);
    expect(flexLevels(bent, ctx).biceps_r).toBe(0);
    const strong = flexOffsets(bent, ctx, { muscle: 1 }, 'male')[livingIndex('biceps_l')]!;
    const weak = flexOffsets(bent, ctx, { muscle: -1 }, 'male')[livingIndex('biceps_l')]!;
    expect(strong).toBeGreaterThan(weak);
  });

  it('tenses glutes and thighs when rising from a squat, not when seated', () => {
    const squat = { ...NEUTRAL_ANGLES, knee: [2, 2] as [number, number], hipFlex: [1.6, 1.6] as [number, number] };
    const rising = flexLevels(squat, { support: 1, tension: 0, rising: 1 });
    const seated = flexLevels(squat, { support: 0.25, tension: 0, rising: 0 });
    expect(rising.glute_l).toBeGreaterThan(0.9);
    expect(rising.quad_l).toBeGreaterThan(0.9);
    expect(seated.glute_l!).toBeLessThan(0.3);
  });

  it('creases the hips and the belly when sitting', () => {
    const sit = { ...NEUTRAL_ANGLES, hipFlex: [1.6, 1.6] as [number, number], knee: [1.6, 1.6] as [number, number] };
    const w = creaseWeights(sit);
    expect(w[CREASE_ZONES.indexOf('hip_l')]).toBeGreaterThan(0.8);
    expect(w[CREASE_ZONES.indexOf('belly')]).toBeGreaterThan(0.5);
    expect(w[CREASE_ZONES.indexOf('knee_r')]).toBeGreaterThan(0.5);
    expect(creaseWeights(NEUTRAL_ANGLES)[CREASE_ZONES.indexOf('hip_l')]).toBe(0);
  });
});

// BLQ1 (SPEC §44.1): constraint solving, colliders (capsule, box, swept), bake determinism, resuming from a
// checkpoint, range invalidation and the compressed cache.
import { describe, expect, it } from 'vitest';
import { bedSupport } from '../model.ts';
import { bakeAll, type Checkpoint } from './bake.ts';
import { ClothCache } from './cache.ts';
import { type BoxCollider, CAPSULE_STRIDE, collideBox, collideCapsule } from './colliders.ts';
import { BEND, buildDistances, maxError, solveDistances, STRETCH } from './constraints.ts';
import { bakeKey, bakeStatic, CAPSULE_FLOATS, CAPSULE_SLOTS, emptyInputs, firstChangedFrame, PARAM_FLOATS } from './inputs.ts';
import { GridUpsampler } from './upsample.ts';

function patch(na: number, nw: number, d: number): Float64Array {
  const x = new Float64Array((na + 1) * (nw + 1) * 3);
  for (let i = 0; i <= na; i++) for (let j = 0; j <= nw; j++) {
    const o = (i * (nw + 1) + j) * 3;
    x[o] = j * d;
    x[o + 2] = i * d;
  }
  return x;
}

function rand(seed: number): () => number {
  let h = seed >>> 0;
  return () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return h / 4294967296;
  };
}

describe('constraints', () => {
  it('stretch error falls to ~0 with zero compliance', () => {
    const na = 6;
    const nw = 6;
    const x = patch(na, nw, 0.05);
    const r = rand(3);
    for (let i = 0; i < x.length; i++) x[i] = x[i]! + (r() - 0.5) * 0.03;
    const set = buildDistances(na, nw, 0.05, 0.05);
    const w = new Float64Array((na + 1) * (nw + 1)).fill(1);
    const before = maxError(x, set, STRETCH);
    for (let k = 0; k < 200; k++) solveDistances(x, w, set, [0, 0, 0], 0b001);
    expect(before).toBeGreaterThan(0.1);
    expect(maxError(x, set, STRETCH)).toBeLessThan(2e-3);
  });

  it('a stiff bend straightens a fold more than a soft one', () => {
    const na = 4;
    const nw = 4;
    const make = (): Float64Array => {
      const x = patch(na, nw, 0.05);
      // Fold the middle column up into a ridge.
      for (let i = 0; i <= na; i++) x[(i * (nw + 1) + 2) * 3 + 1] = 0.04;
      return x;
    };
    const set = buildDistances(na, nw, 0.05, 0.05);
    const w = new Float64Array((na + 1) * (nw + 1)).fill(800);
    const stiff = make();
    const soft = make();
    for (let k = 0; k < 5; k++) {
      solveDistances(stiff, w, set, [0, 0, 0], 0b100);
      solveDistances(soft, w, set, [0, 0, 1e5], 0b100);
    }
    expect(maxError(stiff, set, BEND)).toBeLessThan(maxError(soft, set, BEND));
    expect(maxError(stiff, set, BEND)).toBeLessThan(0.01);
  });
});

describe('colliders', () => {
  it('pushes a particle out of a capsule to radius + margin', () => {
    const cap = new Float64Array([0, 0, -0.5, 0, 0, 0.5, 0.1]);
    const x = new Float64Array([0.05, 0.02, 0]);
    const px = x.slice();
    expect(collideCapsule(x, px, 0, cap, cap, 0, 0.04, 0)).toBe(true);
    expect(Math.hypot(x[0]!, x[1]!)).toBeCloseTo(0.14, 6);
    expect(x[0]!).toBeGreaterThan(0);
  });

  it('keeps a particle on the mattress top plus the margin', () => {
    const box: BoxCollider = { min: [-0.8, 0.3, -1], max: [0.8, 0.54, 1], radius: 0.04, friction: 0 };
    const x = new Float64Array([0.1, 0.53, 0.2]);
    const px = new Float64Array([0.1, 0.6, 0.2]);
    expect(collideBox(x, px, 0, box, 0.02)).toBe(true);
    expect(x[1]!).toBeCloseTo(0.56, 6);
  });

  it('a fast limb sweeping through a particle carries it along instead of through', () => {
    // The capsule (along Z, r 5 cm) moves 40 cm in +X within one substep, across a resting particle at x = 0.
    const c0 = new Float64Array([-0.2, 0, -0.3, -0.2, 0, 0.3, 0.05]);
    const c1 = new Float64Array([0.01, 0, -0.3, 0.01, 0, 0.3, 0.05]);
    const x = new Float64Array([0, 0, 0]);
    const px = x.slice();
    collideCapsule(x, px, 0, c0, c1, 0, 0.02, 0);
    // Without the sweep the particle would pop out behind the limb (x ≈ 0.01 − 0.07).
    expect(x[0]!).toBeCloseTo(0.01 + 0.07, 6);
    expect(CAPSULE_STRIDE).toBe(7);
  });
});

describe('bake', () => {
  const support = bedSupport('furniture.bed_double');
  const statics = { ...bakeStatic(support), na: 12, nw: 14 };

  function inputs(frames: number, roll = 0.2): ReturnType<typeof emptyInputs> {
    const inp = emptyInputs(frames);
    for (let f = 0; f < frames; f++) {
      const p = f * PARAM_FLOATS;
      inp.params.set([0.85, 0.4, 0, 0], p);
      // One torso lying along the bed, rolling sideways over time.
      const o = f * CAPSULE_SLOTS * CAPSULE_FLOATS;
      const x = Math.sin(f * roll) * 0.15;
      inp.capsules.set([x, 0.66, -0.6, x, 0.66, 0.5, 0.13], o);
    }
    return inp;
  }

  it('two bakes are byte-identical', () => {
    const a = bakeAll(statics, inputs(14));
    const b = bakeAll(statics, inputs(14));
    expect(a.validPrefix()).toBe(14);
    expect(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer))).toBe(true);
    expect(Buffer.from(a.bounds.buffer).equals(Buffer.from(b.bounds.buffer))).toBe(true);
  });

  it('resuming from a checkpoint reproduces the full bake', () => {
    const inp = inputs(24);
    const checkpoints: Checkpoint[] = [];
    const full = bakeAll(statics, inp, null, undefined, (c) => checkpoints.push(c));
    const at10 = checkpoints.find((c) => c.frame === 10);
    expect(at10).toBeDefined();
    const resumed = new ClothCache(24, full.n);
    bakeAll(statics, inp, at10!, resumed);
    const per = full.n * 5;
    expect(Buffer.from(full.data.buffer, 11 * per * 2).equals(Buffer.from(resumed.data.buffer, 11 * per * 2))).toBe(true);
  });

  it('rests on the mattress and hangs over the sides', () => {
    const cache = bakeAll(statics, inputs(2, 0));
    const pos = new Float32Array(cache.n * 3);
    const nrm = new Float32Array(cache.n * 3);
    cache.readFrame(1, pos, nrm);
    const row = statics.nw + 1;
    // A particle beside the body on the mattress: on top of it (within the margins), and the side hem below the top.
    const mid = (Math.round(statics.na * 0.7) * row + 3) * 3;
    expect(pos[mid + 1]!).toBeGreaterThan(support.top);
    expect(pos[mid + 1]!).toBeLessThan(support.top + 0.1);
    const hem = (Math.round(statics.na * 0.6) * row) * 3;
    expect(pos[hem + 1]!).toBeLessThan(support.top - 0.1);
    for (let i = 0; i < pos.length; i++) expect(Number.isFinite(pos[i]!)).toBe(true);
  });
});

describe('cache and invalidation', () => {
  it('finds the first changed frame and keeps the frames before it', () => {
    const a = emptyInputs(30);
    const b = emptyInputs(30);
    a.capsules[0] = 0.2;
    b.capsules[0] = 0.2;
    const o = 17 * CAPSULE_SLOTS * CAPSULE_FLOATS + 3;
    b.capsules[o] = 0.05;
    expect(firstChangedFrame(a, a)).toBe(-1);
    expect(firstChangedFrame(a, b)).toBe(17);
    // Sub-millimetre resampling noise is not a change.
    const c = emptyInputs(30);
    c.capsules[0] = 0.2005;
    expect(firstChangedFrame(a, c)).toBe(-1);
    expect(firstChangedFrame(emptyInputs(30), emptyInputs(40))).toBe(30);
    const statics = bakeStatic(bedSupport('furniture.bed_double'));
    expect(bakeKey(statics, a)).not.toBe(bakeKey(statics, b));
    const cache = new ClothCache(30, 4);
    const pos = new Float32Array(12);
    const nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    for (let f = 0; f < 30; f++) cache.writeFrame(f, pos, nrm);
    cache.invalidateFrom(17);
    expect(cache.validPrefix()).toBe(17);
    expect(cache.isValid(16)).toBe(true);
    expect(cache.isValid(17)).toBe(false);
  });

  it('round-trips positions and normals through 16 bits', () => {
    const n = 50;
    const r = rand(9);
    const pos = new Float32Array(n * 3).map(() => (r() - 0.5) * 2.4);
    const nrm = new Float32Array(n * 3);
    for (let p = 0; p < n; p++) {
      const v = [r() - 0.5, r() - 0.5, r() - 0.5];
      const l = Math.hypot(v[0]!, v[1]!, v[2]!);
      nrm.set([v[0]! / l, v[1]! / l, v[2]! / l], p * 3);
    }
    const cache = new ClothCache(1, n);
    cache.writeFrame(0, pos, nrm);
    const p2 = new Float32Array(n * 3);
    const n2 = new Float32Array(n * 3);
    cache.readFrame(0, p2, n2);
    for (let i = 0; i < n * 3; i++) {
      expect(Math.abs(p2[i]! - pos[i]!)).toBeLessThan(1e-4);
      expect(Math.abs(n2[i]! - nrm[i]!)).toBeLessThan(2e-3);
    }
  });

  it('upsamples a flat grid exactly', () => {
    const src = new Float32Array(5 * 4 * 3);
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 3; j++) src.set([j * 0.1, 0.5, i * 0.2], (i * 4 + j) * 3);
    const up = new GridUpsampler(4, 3, 8, 6);
    const dst = new Float32Array(9 * 7 * 3);
    up.apply(src, dst);
    const o = (3 * 7 + 5) * 3;
    expect(dst[o]!).toBeCloseTo(0.25, 5);
    expect(dst[o + 1]!).toBeCloseTo(0.5, 5);
    expect(dst[o + 2]!).toBeCloseTo(0.3, 5);
  });
});

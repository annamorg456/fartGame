import { describe, expect, it } from 'vitest';
import { HairSprings, type SpringDyn } from '../hair/springs.ts';
import { REGION_COUNT } from '../softTissue/regions.ts';
import { REGION_DYNAMICS, SAMPLE_RATE, SecondaryMotion, springOffset1 } from '../softTissue/secondaryMotion.ts';
import { GRID_RATE, PoseRing, PROGRESSIVE_POSES, type RingPoser } from './poseRing.ts';
import { springWeights } from './weights.ts';

const H = 1 / SAMPLE_RATE;
const landing = (stop: number) => (t: number): number => (t < stop ? -2 * (t - stop) : 0);

/** Anchors of a landing at 1 s with a per-region wobble (deterministic in t). */
function anchors(t: number, out: Float32Array): void {
  out.fill(0);
  for (let r = 0; r < REGION_COUNT; r++) {
    out[r * 3] = 0.02 * Math.cos(3 * t + r);
    out[r * 3 + 1] = 0.9 + landing(1)(t) + 0.01 * Math.sin(7 * t + r);
  }
}

describe('spring FIR weights', () => {
  it('match the integrated filter (still, steady and landing windows)', () => {
    const glute = REGION_DYNAMICS.glute;
    const w = springWeights(19, H, glute);
    const dot = (s: number[]): number => s.reduce((e, v, j) => e + w[j]! * (v - s[0]!), 0);
    expect(dot(Array(19).fill(0.4))).toBe(0);
    const steady = Array.from({ length: 19 }, (_, i) => 0.3 + 1.4 * i * H);
    expect(Math.abs(dot(steady))).toBeLessThan(1e-9);
    for (const end of [0.9, 1, 1.05, 1.2, 1.5]) {
      const s = Array.from({ length: 19 }, (_, i) => 1.1 + landing(1)(end - (18 - i) * H));
      expect(dot(s)).toBeCloseTo(springOffset1(s, H, glute), 10);
    }
  });
});

describe('shared pose ring', () => {
  it('poses each grid time once for every channel and pools pruned records', () => {
    const ring = new PoseRing();
    ring.configure([2, 3]);
    let poses = 0;
    const poser: RingPoser = (t, [a, b]) => {
      poses++;
      a!.fill(t);
      b!.fill(-t);
    };
    ring.invalidate(1, 0, 0);
    ring.beginFrame(poser);
    expect(ring.channel(0).at(5)![0]).toBeCloseTo(5 / GRID_RATE);
    expect(ring.channel(1).at(5)![2]).toBeCloseTo(-5 / GRID_RATE);
    expect(ring.channel(1).at(-3)).toBe(ring.channel(1).at(0));
    expect(poses).toBe(2);
    ring.prune(5, 5);
    expect(ring.size).toBe(1);
    const epoch = ring.epoch;
    ring.invalidate(1, 0, 0);
    expect(ring.epoch).toBe(epoch);
    ring.invalidate(2, 0, 0);
    expect(ring.epoch).toBe(epoch + 1);
    expect(ring.size).toBe(0);
  });

  it('stops at the frame budget', () => {
    const ring = new PoseRing();
    ring.configure([1]);
    ring.beginFrame((t, [a]) => a!.fill(t), 2);
    expect(ring.channel(0).at(1)).not.toBeNull();
    expect(ring.channel(0).at(2)).not.toBeNull();
    expect(ring.channel(0).at(3)).toBeNull();
    expect(ring.starved).toBe(true);
    expect(ring.channel(0).at(1)).not.toBeNull();
  });
});

describe('progressive spring windows', () => {
  it('FLESH1: hold, then converge within 6 frames to the cold exact offsets bit for bit', () => {
    const t = 1.137;
    const cold = new SecondaryMotion().offsetsAt(t, anchors, new Float32Array(REGION_COUNT * 3));
    const ring = new PoseRing();
    ring.configure([REGION_COUNT * 3]);
    ring.invalidate(1, 0, 0);
    const motion = new SecondaryMotion();
    const out = new Float32Array(REGION_COUNT * 3).fill(7);
    const poser: RingPoser = (at, [a]) => anchors(at, a!);
    let frames = 0;
    let done = false;
    while (!done && frames < 20) {
      ring.beginFrame(poser, PROGRESSIVE_POSES);
      done = motion.offsetsFrom(t, ring.channel(0), out);
      expect(ring.poses).toBeLessThanOrEqual(PROGRESSIVE_POSES);
      if (!done) expect(out[0]).toBe(7);
      frames++;
    }
    expect(done).toBe(true);
    expect(frames).toBeLessThanOrEqual(6);
    expect(Array.from(out)).toEqual(Array.from(cold));
  });

  it('HAIR1: the same window from the shared ring as from its own sampler', () => {
    const dyn: SpringDyn[] = [{ freq: 1.6, damping: 0.32, gain: 1, max: 1 }, { freq: 2.4, damping: 0.4, gain: 0.7, max: 0.3 }];
    const nodes = (at: number, out: Float32Array): void => {
      for (let i = 0; i < out.length; i++) out[i] = (at >= 0.5 ? 0.1 : 0) * (1 + i) + 0.01 * Math.sin(5 * at + i);
    };
    const own = new HairSprings();
    own.configure(dyn);
    own.invalidate('a');
    const cold = own.offsetsAt(0.81, nodes, new Float32Array(6));
    const shared = new HairSprings();
    shared.configure(dyn);
    const ring = new PoseRing();
    ring.configure([REGION_COUNT * 3, 6]);
    ring.invalidate(1, 0, 0);
    const out = new Float32Array(6);
    let frames = 0;
    let done = false;
    while (!done && frames < 20) {
      ring.beginFrame((at, [, b]) => nodes(at, b!), PROGRESSIVE_POSES);
      done = shared.offsetsFrom(0.81, ring.channel(1), out);
      frames++;
    }
    expect(frames).toBeLessThanOrEqual(6);
    expect(Array.from(out)).toEqual(Array.from(cold));
  });

  it('playing reuses the previous samples (about one new pose per grid step)', () => {
    const ring = new PoseRing();
    ring.configure([REGION_COUNT * 3]);
    ring.invalidate(1, 0, 0);
    const motion = new SecondaryMotion();
    const out = new Float32Array(REGION_COUNT * 3);
    let poses = 0;
    const poser: RingPoser = (at, [a]) => {
      poses++;
      anchors(at, a!);
    };
    ring.beginFrame(poser);
    motion.offsetsFrom(2, ring.channel(0), out);
    const first = poses;
    for (let frame = 1; frame <= 60; frame++) {
      ring.beginFrame(poser, PROGRESSIVE_POSES);
      expect(motion.offsetsFrom(2 + frame / 60, ring.channel(0), out)).toBe(true);
      ring.prune(Math.floor((2 + frame / 60) * SAMPLE_RATE) - 22, Math.floor((2 + frame / 60) * SAMPLE_RATE) + 2);
    }
    expect(first).toBeLessThanOrEqual(19);
    expect(poses - first).toBeLessThanOrEqual(31);
  });
});

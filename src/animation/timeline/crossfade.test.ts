import { describe, expect, it } from 'vitest';
import { activeBoundaries, boundaries, inertialize } from '../polish/inertial.ts';
import { blockSpans, DIP_MIN, dipCrossfades, sampleLayers, spanEnvelope, stepSides } from './crossfade.ts';
import type { ClipBlock } from './model.ts';

const block = (id: string, clipId: string, start: number, length: number, extra: Partial<ClipBlock> = {}): ClipBlock => ({
  id, clipId, start, length, speed: 1, offset: 0, weight: 1, blendIn: 0.2, blendOut: 0.2, loop: false, ...extra,
});
const FPS = 30;

describe('crossfade dips through the layer below (follow-up #44)', () => {
  it('leaves pairs alone that do not need a dip, and blocks that do not crossfade', () => {
    const blocks = [block('a', 'clip.hips', 0, 2), block('b', 'clip.cross', 2, 2), block('c', 'clip.point', 5, 1)];
    const out = dipCrossfades(blocks, FPS, () => false);
    expect(out).toEqual(blocks);
    expect(out[0]).toBe(blocks[0]);
    let asked = 0;
    dipCrossfades(blocks, FPS, () => ++asked > 0);
    expect(asked).toBe(1); // only the touching pair a–b; c is 1 s away
  });

  it('a touching pair ends and starts around the middle, ramps of at least DIP_MIN / 2, no longer touching', () => {
    const blocks = [block('a', 'clip.hips', 0, 2), block('b', 'clip.cross', 2, 2, { offset: 0.1 })];
    const [a, b] = dipCrossfades(blocks, FPS, (x, y, t) => x.id === 'a' && y.id === 'b' && Math.abs(t - 2) < 1e-9);
    expect(a!.start + a!.length).toBeLessThan(2);
    expect(b!.start).toBeGreaterThan(2);
    expect(a!.blendOut + b!.blendIn + (b!.start - a!.start - a!.length)).toBeCloseTo(DIP_MIN, 5);
    expect(b!.start + b!.length).toBeCloseTo(4); // ends where it did
    expect(b!.offset).toBeCloseTo(0.1 + (b!.start - 2)); // plays the frames it had at those times
    // The base gets the middle: both envelopes are 0 at the centre, and the spans no longer merge into a crossfade.
    const spans = blockSpans([a!, b!], FPS);
    expect(spans[0]!.end).toBeLessThan(spans[1]!.start);
    const at = sampleLayers({ upper: [a!, b!] }, 2, FPS, () => 3);
    expect(at).toEqual([]);
    const before = sampleLayers({ upper: [a!, b!] }, 1.6, FPS, () => 3);
    expect(before.map((s) => s.blockId)).toEqual(['a']);
  });

  it('an overlapping pair dips over its overlap (when longer than DIP_MIN)', () => {
    const blocks = [block('b', 'clip.point', 1.5, 2), block('a', 'clip.hips', 0, 2.5)];
    const [a, b] = dipCrossfades(blocks, FPS, () => true);
    expect(a!.id).toBe('a');
    const centre = (1.5 + 2.5) / 2;
    expect(a!.start + a!.length).toBeCloseTo(centre - 2.5 / FPS / 2);
    expect(b!.start).toBeCloseTo(centre + 2.5 / FPS / 2);
    expect(a!.blendOut).toBeCloseTo(0.5 - 2.5 / FPS / 2);
  });

  it('keeps the crossfade when a block is too short to ramp out on its own', () => {
    const blocks = [block('a', 'clip.hips', 0, 0.2), block('b', 'clip.cross', 0.2, 2)];
    expect(dipCrossfades(blocks, FPS, () => true)).toEqual(blocks);
  });
});

describe('inertial steps switch at the boundary instant (follow-up #44 block-end spike)', () => {
  // A scalar stand-in for the runtime: the default pose is 0, a block plays 100 + 50 · clip time (a knee angle), the
  // polish adds the decaying outgoing − incoming difference of every boundary running at t (polish/rig.ts).
  const inertial = (): boolean => true;
  const pose = (layers: Record<string, ClipBlock[]>, t: number, envelopeT: number): number => {
    const samples = sampleLayers(layers, t, FPS, () => 5, { inertial, envelopeT });
    const share = samples.reduce((sum, s) => sum + s.weight, 0);
    return samples.reduce((sum, s) => sum + s.weight * (100 + 50 * s.localTime), 0) + (1 - Math.min(1, share)) * 0;
  };
  const played = (layers: Record<string, ClipBlock[]>, t: number): number => {
    const list = Object.values(layers)[0]!;
    const spans = blockSpans(list, FPS);
    const steps = stepSides(spans, inertial);
    const bounds = boundaries(spans.map((s, i) => ({ ...s, inertialIn: steps[i]!.in, inertialOut: steps[i]!.out })));
    let offset = 0;
    for (const b of activeBoundaries(bounds, t)) {
      const x0 = pose(layers, b.t, b.t - 1e-4) - pose(layers, b.t, b.t + 1e-4);
      offset += inertialize(x0, 0, b.length, t - b.t);
    }
    return pose(layers, t, t) + offset;
  };

  it('a lying bicycle ending at 34.5 + 2.2 − 0.45 = 36.25 (exact in floats) has no one-sample pop there', () => {
    const layers = { base: [block('bike', 'clip.lie_bicycle', 34.5, 2.2, { blendIn: 0.3, blendOut: 0.45 })] };
    const at = 34.5 + 2.2 - 0.45;
    expect(at).toBe(36.25);
    const before = played(layers, at - 1e-3);
    const now = played(layers, at);
    const after = played(layers, at + 1e-3);
    // The outgoing pose is ~187.5: the doubled pose (2 · 187.5) used to land exactly on the boundary.
    expect(Math.abs(now - before)).toBeLessThan(0.2);
    expect(Math.abs(after - now)).toBeLessThan(0.2);
    // The step itself: from the boundary on, the incoming side (the block is out).
    const [span] = blockSpans(layers.base, FPS);
    expect(spanEnvelope(span!, at, { in: true, out: true })).toBe(0);
    expect(spanEnvelope(span!, at - 1e-9, { in: true, out: true })).toBe(1);
    // A ramped fade-out is unchanged (full weight at the start of its fade).
    expect(spanEnvelope(span!, at, { in: false, out: false })).toBe(1);
  });

  it('the fade-in boundary and a touching pair are continuous at their instants too', () => {
    const layers = { upper: [block('a', 'clip.tap_out', 8, 2, { blendOut: 0.35 }), block('b', 'clip.cover_nose', 10, 3, { blendOut: 0.35 })] };
    const spans = blockSpans(layers.upper, FPS);
    const steps = stepSides(spans, inertial);
    const bounds = boundaries(spans.map((s, i) => ({ ...s, inertialIn: steps[i]!.in, inertialOut: steps[i]!.out })));
    for (const b of bounds) {
      const now = played(layers, b.t);
      expect(Math.abs(now - played(layers, b.t - 1e-3)), `at ${b.t}`).toBeLessThan(0.2);
      expect(Math.abs(played(layers, b.t + 1e-3) - now), `after ${b.t}`).toBeLessThan(0.2);
    }
  });
});

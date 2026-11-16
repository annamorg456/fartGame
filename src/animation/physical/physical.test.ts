import { describe, expect, it } from 'vitest';
import { activeSpan, ragdollSpans, ragdollWeight, type RagdollSpan } from './blend.ts';
import { bakeRagdoll, flatSupport, HINGES, hingeBend, POINT_COUNT, POINT_RADII, ragdollKey, sampleBake, type SupportField } from './ragdoll.ts';
import {
  bodyFactors, DEFAULT_PHYSICALITY, impulseResponse, MAX_RESPONSE_DEG, type PhysicalImpulse, RESPONSE_SHAPES, responseRotations, settleTime,
} from './responses.ts';
import { rootLag } from './swing.ts';
import type { ClipBlock } from '../timeline/model.ts';
import { createCharacter, createEmptyDocument } from '../../document/factory.ts';
import { documentImpulses } from './impulses.ts';

const opts = { amount: DEFAULT_PHYSICALITY, body: bodyFactors(undefined) };

describe('impulse responses', () => {
  it('peaks at 1 after the impulse, overshoots and settles', () => {
    const { freq, damping } = RESPONSE_SHAPES.landing;
    expect(impulseResponse(-0.1, freq, damping)).toBe(0);
    expect(impulseResponse(0, freq, damping)).toBe(0);
    let peak = 0;
    let low = 0;
    for (let t = 0; t < 2; t += 0.005) {
      const h = impulseResponse(t, freq, damping);
      peak = Math.max(peak, h);
      low = Math.min(low, h);
    }
    expect(peak).toBeCloseTo(1, 2);
    expect(low).toBeLessThan(-0.1);
    const settle = settleTime(freq, damping);
    expect(settle).toBeGreaterThan(0.4);
    expect(settle).toBeLessThan(1.2);
    for (let t = settle; t < settle + 2; t += 0.05) expect(Math.abs(impulseResponse(t, freq, damping))).toBeLessThan(0.021);
  });

  it('every kind settles within 1.2 s (quick, natural recoils)', () => {
    for (const shape of Object.values(RESPONSE_SHAPES)) expect(settleTime(shape.freq, shape.damping)).toBeLessThan(1.2);
  });

  it('a landing bends the spine forward then settles to nothing', () => {
    const impulses: PhysicalImpulse[] = [{ t: 1, kind: 'landing', strength: 1, key: 'a' }];
    expect(responseRotations(impulses, 0.9, opts).size).toBe(0);
    const at = responseRotations(impulses, 1.12, opts);
    expect(at.get('spine_01')![0]).toBeGreaterThan(2);
    const late = responseRotations(impulses, 5, opts);
    expect(late.size).toBe(0);
  });

  it('a fart blast from the front tips the head back; physicality scales and 0 turns it off', () => {
    const blast: PhysicalImpulse[] = [{ t: 0, kind: 'blast', strength: 1, dir: [0, -1], key: 'b' }];
    const head = responseRotations(blast, 0.08, opts).get('head')!;
    expect(head[0]).toBeLessThan(-3);
    const strong = responseRotations(blast, 0.08, { ...opts, amount: 1 }).get('head')!;
    expect(strong[0]).toBeCloseTo(head[0] * 2, 5);
    expect(responseRotations(blast, 0.08, { ...opts, amount: 0 }).size).toBe(0);
    // Keyed head actions win.
    expect(responseRotations(blast, 0.08, { ...opts, head: 0 }).get('head')?.[0] ?? 0).toBe(0);
  });

  it('a blast from nearly straight on turns the head a little, continuously (no flip between full turns)', () => {
    const turn = (dx: number): number => responseRotations([{ t: 0, kind: 'blast', strength: 1, dir: [dx, -1], key: 'b' }], 0.08, opts).get('head')![1];
    const full = turn(1e6);
    expect(Math.abs(turn(0.01))).toBeLessThan(Math.abs(full) * 0.05);
    expect(Math.sign(turn(0.01))).toBe(-Math.sign(turn(-0.01)));
    expect(turn(1)).toBeCloseTo(full, 6); // from 30° off the front on: the full turn, as before
    expect(Math.abs(turn(0.3))).toBeLessThan(Math.abs(full));
  });

  it('is clamped and a pure function of t', () => {
    const many: PhysicalImpulse[] = Array.from({ length: 12 }, (_, i) => ({ t: 0, kind: 'satOn' as const, strength: 2, key: `k${i}` }));
    const r = responseRotations(many, 0.1, { ...opts, amount: 1 });
    for (const v of r.values()) for (const a of v) expect(Math.abs(a)).toBeLessThanOrEqual(MAX_RESPONSE_DEG);
    expect(responseRotations(many, 0.37, opts)).toEqual(responseRotations(many, 0.37, opts));
  });
});

describe('pendulum swing', () => {
  it('a still or steadily moving root leaves no lag; a start swings back', () => {
    expect(rootLag(() => ({ x: 1, y: 0, z: 2, yaw: 0.3 }), 2).z).toBe(0);
    const steady = rootLag((t) => ({ x: 0, y: 0, z: t, yaw: 0 }), 3);
    expect(Math.abs(steady.z)).toBeLessThan(1e-3);
    // Walks forward from t = 1: the hanging arms lag behind (negative z in the character's frame).
    const start = rootLag((t) => ({ x: 0, y: 0, z: Math.max(0, t - 1) * 1.2, yaw: 0 }), 1.2);
    expect(start.z).toBeLessThan(-0.005);
  });
});

/** A standing body facing +Z (X = its left), feet on y = 0. */
function standing(dx = 0, dy = 0, dz = 0): Float32Array {
  const p: Array<[number, number, number]> = [
    [0, 1.0, 0], [0, 1.35, 0], [0, 1.5, 0], [0, 1.64, 0.02],
    [0.18, 1.42, 0], [0.22, 1.14, -0.01], [0.24, 0.9, 0.02],
    [-0.18, 1.42, 0], [-0.22, 1.14, -0.01], [-0.24, 0.9, 0.02],
    [0.1, 0.95, 0], [0.1, 0.52, 0.02], [0.1, 0.1, 0],
    [-0.1, 0.95, 0], [-0.1, 0.52, 0.02], [-0.1, 0.1, 0],
  ];
  return new Float32Array(p.flatMap(([x, y, z]) => [x + dx, y + dy, z + dz]));
}

describe('ragdoll-lite', () => {
  it('falls, settles on the floor and keeps its joint limits', () => {
    const start = standing();
    const prev = standing(0, 0, -0.03); // moving forward at ~0.9 m/s
    const bake = bakeRagdoll({ start, previous: prev, support: flatSupport(0), seed: 7 });
    expect(bake.settledAt).toBeLessThan(3);
    const last = sampleBake(bake, 10, new Float32Array(POINT_COUNT * 3));
    for (let i = 0; i < POINT_COUNT; i++) expect(last[i * 3 + 1]! - POINT_RADII[i]!).toBeGreaterThan(-1e-3);
    // Down on the floor: the pelvis is low.
    expect(last[1]!).toBeLessThan(0.4);
    // Soft limits: a few degrees over while it falls, at most ~4° once it rests.
    for (let f = 0; f < bake.count; f++) {
      const frame = bake.frames.subarray(f * POINT_COUNT * 3, (f + 1) * POINT_COUNT * 3);
      HINGES.forEach(([, , , max], k) => expect(hingeBend(frame, k)).toBeLessThanOrEqual(max + 10));
    }
    HINGES.forEach(([, , , max], k) => expect(hingeBend(last, k)).toBeLessThanOrEqual(max + 4));
  });

  it('is deterministic: two bakes are byte-identical', () => {
    const input = { start: standing(), previous: standing(0.02, 0, 0), support: flatSupport(0), seed: 3 };
    const a = bakeRagdoll(input);
    const b = bakeRagdoll(input);
    expect(Buffer.from(a.frames.buffer).equals(Buffer.from(b.frames.buffer))).toBe(true);
    expect(ragdollKey(input)).toBe(ragdollKey({ ...input }));
    expect(ragdollKey(input)).not.toBe(ragdollKey({ ...input, seed: 4 }));
  });

  it('settles on whatever is below (a couch seat), not through it', () => {
    // A 2 m × 0.8 m seat 0.45 m high around the origin, floor elsewhere (5 cm cells over 4 × 4 m).
    const cell = 0.05;
    const n = 81;
    const heights = new Float32Array(n * n);
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const x = -2 + ix * cell;
        const z = -2 + iz * cell;
        heights[iz * n + ix] = Math.abs(x) <= 1 && Math.abs(z) <= 0.4 ? 0.45 : 0;
      }
    }
    const support: SupportField = { x0: -2, z0: -2, cell, nx: n, nz: n, heights, outside: 0, floor: 0 };
    // Lying along X, 30 cm above the seat.
    const lying = new Float32Array(POINT_COUNT * 3);
    const s = standing();
    for (let i = 0; i < POINT_COUNT; i++) {
      lying[i * 3] = s[i * 3 + 1]! - 0.9;
      lying[i * 3 + 1] = 0.45 + 0.3 + s[i * 3]!;
      lying[i * 3 + 2] = s[i * 3 + 2]!;
    }
    const bake = bakeRagdoll({ start: lying, support, seed: 1 });
    const last = sampleBake(bake, 10, new Float32Array(POINT_COUNT * 3));
    expect(last[1]!).toBeGreaterThan(0.45 + 0.05);
    expect(last[1]!).toBeLessThan(0.45 + 0.2);
  });
});

/** A couch: seat 0.45 m (z −0.25…0.3), backrest 0.85 m behind it, armrests 0.62 m at |x| 1…1.2, floor elsewhere. */
function couch(): SupportField {
  const cell = 0.05;
  const n = 81;
  const heights = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const x = -2 + ix * cell;
      const z = -2 + iz * cell;
      let h = 0;
      if (Math.abs(x) <= 1.2 && z >= -0.45 && z <= 0.3) h = Math.abs(x) > 1 ? 0.62 : z < -0.25 ? 0.85 : 0.45;
      heights[iz * n + ix] = h;
    }
  }
  return { x0: -2, z0: -2, cell, nx: n, nz: n, heights, outside: 0, floor: 0 };
}

/** Seated on the couch facing +Z, hands on the lap. */
function seated(dx = 0): Float32Array {
  const p: Array<[number, number, number]> = [
    [0, 0.56, -0.05], [0, 0.9, -0.08], [0, 1.05, -0.07], [0, 1.2, -0.04],
    [0.18, 0.98, -0.08], [0.22, 0.72, -0.02], [0.2, 0.56, 0.22],
    [-0.18, 0.98, -0.08], [-0.22, 0.72, -0.02], [-0.2, 0.56, 0.22],
    [0.1, 0.53, 0], [0.12, 0.53, 0.42], [0.12, 0.09, 0.48],
    [-0.1, 0.53, 0], [-0.12, 0.53, 0.42], [-0.12, 0.09, 0.48],
  ];
  return new Float32Array(p.flatMap(([x, y, z]) => [x + dx, y, z]));
}

describe('ragdoll-lite on a couch', () => {
  it('a seated faint slumps onto the seat: never flung up, the pelvis stays on the seat', () => {
    const start = seated();
    const bake = bakeRagdoll({ start, previous: seated(-0.01), support: couch(), seed: 5 });
    const n = POINT_COUNT * 3;
    let top = 0;
    for (let f = 0; f < bake.count; f++) for (let i = 0; i < POINT_COUNT; i++) top = Math.max(top, bake.frames[f * n + i * 3 + 1]!);
    expect(top).toBeLessThan(1.25);
    // Left (ANQ3 log): leaning on the backrest's vertical face it keeps twitching, so it rests only at the 3 s cap.
    const last = sampleBake(bake, 10, new Float32Array(n));
    expect(last[1]!).toBeGreaterThan(0.45);
    expect(last[1]!).toBeLessThan(0.7);
    // The head ends lower than it started (slumped), not above.
    expect(last[3 * 3 + 1]!).toBeLessThan(1.15);
  });
});

const block = (id: string, clipId: string, start: number, extra: Partial<ClipBlock> = {}): ClipBlock => ({
  id, clipId, start, length: 3, speed: 1, offset: 0, weight: 1, blendIn: 0.3, blendOut: 0.3, loop: false, ...extra,
});

describe('ragdoll blend', () => {
  it('a fallen block starts a span that holds until the get-up blends it out', () => {
    const spans = ragdollSpans({ base: [block('a', 'clip.idle_breathing', 0), block('f', 'clip.fallen_starfish', 2), block('g', 'clip.stand_up', 5, { blendIn: 0.5 })] }, () => null);
    expect(spans).toHaveLength(1);
    const span = spans[0]!;
    expect(span).toMatchObject({ kind: 'fall', start: 2, end: 5, blendOut: 0.5 });
    expect(ragdollWeight(span, 1.99)).toBe(0);
    expect(ragdollWeight(span, 2 + span.blendIn)).toBeCloseTo(1, 6);
    expect(ragdollWeight(span, 4)).toBe(1);
    expect(ragdollWeight(span, 5.25)).toBeGreaterThan(0);
    expect(ragdollWeight(span, 5.25)).toBeLessThan(1);
    expect(ragdollWeight(span, 5.5)).toBe(0);
    expect(activeSpan(spans, 6)).toBeNull();
  });

  it('blends continuously in and out', () => {
    const span: RagdollSpan = { id: 's', kind: 'faint', start: 1, blendIn: 0.2, end: 3, blendOut: 0.4 };
    let prev = 0;
    for (let t = 0.9; t < 3.6; t += 0.001) {
      const w = ragdollWeight(span, t);
      expect(Math.abs(w - prev)).toBeLessThan(0.02);
      prev = w;
    }
  });

  it('a faint goes limp at its marker and a derived S4 fall ends at its join', () => {
    const spans = ragdollSpans({
      upper: [block('u', 'clip.react_faint', 1, { offset: 0 })],
      base: [block('fall:e1', 'clip.fallen_knockback', 6, { length: 3, blendOut: 0.5 })],
    }, (id) => (id === 'clip.react_faint' ? 0.7 : null));
    expect(spans[0]).toMatchObject({ kind: 'faint', start: 1.7 });
    // The later fall cuts the faint off at its own start.
    expect(spans[0]!.end).toBe(6);
    expect(spans[1]).toMatchObject({ kind: 'collapse', start: 6, end: 8.5, blendOut: 0.5 });
  });
});

describe('document impulses', () => {
  it('a join lands on the one below (satOn) and the joiner lands; farts and cushions jolt', () => {
    const doc = createEmptyDocument('t', '2026-01-01T00:00:00.000Z');
    const a = createCharacter('a', 'male', 'A');
    const b = createCharacter('b', 'female', 'B');
    b.attachment = { target: { type: 'character', id: 'a' }, anchor: 'belly', pose: 'sit', offset: [0, 0, 0], rotationDeg: { yaw: 0, pitch: 0, roll: 0 }, followTarget: true };
    doc.entities = { a, b };
    doc.order = ['a', 'b'];
    const spot = { position: [1, 0, 0] as [number, number, number], rotationDeg: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    doc.timeline.tracks = {
      b: { stackEvents: [{ id: 'j', t: 1, kind: 'join', duration: 0.5, height: 0.35, spot, clipId: 'clip.idle_breathing' }] },
      a: { events: [{ id: 'f', t: 3, kind: 'fart', presetId: 'fart-puff', palette: 'green', sizeScale: 1, seed: 1 }] },
    };
    const derived = [{ id: 'c~a~0', cushionId: 'c', characterId: 'a', t: 5, seed: 1 }];
    const forA = documentImpulses(doc, 'a', derived, () => undefined);
    expect(forA.map((i) => [i.kind, i.t])).toEqual([['satOn', 1.5], ['jolt', 3], ['jolt', 5]]);
    const forB = documentImpulses(doc, 'b', [], () => undefined);
    expect(forB.map((i) => [i.kind, i.t])).toEqual([['landing', 1.5]]);
  });
});

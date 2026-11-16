// PERF6: the allocation-free capsuleSpheres with its broad phase and the neighbour grid give exactly the results of
// the code they replace (kept here as the reference).
import { describe, expect, it } from 'vitest';
import type { Capsule } from '../proxy/capsules.ts';
import { CANDIDATE_MARGIN, capsuleSpheres, type ContactPrimitive, type Vec3 } from './contacts.ts';
import { type Center, nearbyCharacters } from './neighbors.ts';

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

function segmentPointDistance(a: Vec3, b: Vec3, p: Vec3): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]));
}

/** capsuleSpheres before PERF6. */
function reference(other: readonly Capsule[], self: readonly Capsule[], source: string, bias = 0): ContactPrimitive[] {
  const out: ContactPrimitive[] = [];
  for (const c of other) {
    let bestT = 0;
    let bestD = Infinity;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const q: Vec3 = [c.a[0] + (c.b[0] - c.a[0]) * t, c.a[1] + (c.b[1] - c.a[1]) * t, c.a[2] + (c.b[2] - c.a[2]) * t];
      for (const s of self) {
        const d = segmentPointDistance(s.a, s.b, q) - s.radius;
        if (d < bestD) {
          bestD = d;
          bestT = t;
        }
      }
    }
    if (bestD - c.radius > CANDIDATE_MARGIN + bias) continue;
    const point: Vec3 = [c.a[0] + (c.b[0] - c.a[0]) * bestT, c.a[1] + (c.b[1] - c.a[1]) * bestT, c.a[2] + (c.b[2] - c.a[2]) * bestT];
    out.push({ kind: 'sphere', point, normal: [0, 1, 0], radius: c.radius + bias, extent: 0, source: `${source}:${c.id}` });
  }
  return out;
}

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function bodyAt(rand: () => number, x: number, z: number): Capsule[] {
  return Array.from({ length: 12 }, (_, i) => {
    const a: Vec3 = [x + (rand() - 0.5) * 0.6, rand() * 1.7, z + (rand() - 0.5) * 0.6];
    const b: Vec3 = [a[0] + (rand() - 0.5) * 0.4, a[1] + (rand() - 0.5) * 0.4, a[2] + (rand() - 0.5) * 0.4];
    return { id: `c${i}`, a, b, radius: 0.04 + rand() * 0.12 } as Capsule;
  });
}

describe('FLESH1 contact candidates (PERF6)', () => {
  it('capsuleSpheres matches the reference exactly, near and far, with and without a bias', () => {
    const rand = random(7);
    for (let k = 0; k < 60; k++) {
      const self = bodyAt(rand, 0, 0);
      const other = bodyAt(rand, (rand() - 0.5) * 2.5, (rand() - 0.5) * 2.5);
      const bias = k % 3 === 0 ? 0.02 : 0;
      expect(capsuleSpheres(other, self, 'body:x', bias)).toEqual(reference(other, self, 'body:x', bias));
    }
  });

  it('the neighbour grid finds exactly the pairs within the radius', () => {
    const rand = random(11);
    const centers = new Map<string, Center | null>();
    for (let i = 0; i < 24; i++) centers.set(`ch${i}`, i === 5 ? null : [(rand() - 0.5) * 12, rand(), (rand() - 0.5) * 12]);
    const near = nearbyCharacters(centers, 2.5);
    for (const [id, c] of centers) {
      for (const [other, o] of centers) {
        if (other === id) continue;
        const expected = !c || !o || Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) <= 2.5;
        expect(near.get(id)!.has(other)).toBe(expected);
      }
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  bodyMass, deformSoftMesh, dentAt, recovery, recoveryWindow, seatSink, sitImprint, softDeformState, softMeshData, type SoftPrimitive,
} from './deform.ts';
import { regionMask, softAmountOf, softProfileFor, softSettingsOf, supportAt, vertexSoftness } from './regions.ts';
import { tessellate } from './tessellate.ts';

/** A flat square grid at height `y` (n × n quads of `size` m), normals up, soft everywhere with `limit`. */
function plate(n: number, size: number, y: number, limit: number) {
  const rest: number[] = [];
  const normals: number[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      rest.push(-size / 2 + (size * i) / n, y, -size / 2 + (size * j) / n);
      normals.push(0, 1, 0);
    }
  }
  const count = rest.length / 3;
  const data = softMeshData(Float32Array.from(rest), Float32Array.from(normals), new Float32Array(count).fill(limit), new Float32Array(count).fill(1));
  return { data, positions: Float32Array.from(rest), normals: Float32Array.from(normals), state: softDeformState(count), n };
}

const minY = (positions: Float32Array): number => {
  let y = Infinity;
  for (let i = 1; i < positions.length; i += 3) y = Math.min(y, positions[i]!);
  return y;
};
const maxY = (positions: Float32Array): number => {
  let y = -Infinity;
  for (let i = 1; i < positions.length; i += 3) y = Math.max(y, positions[i]!);
  return y;
};

const sphere = (x: number, y: number, z: number, r: number, amount = 1): SoftPrimitive => ({ a: [x, y, z], b: [x, y, z], radius: r, amount });

describe('soft furniture regions (QR8)', () => {
  it('masks the couch seat cushions soft at the top and rigid at the base and legs', () => {
    const couch = softProfileFor('furniture.couch_3seat')!;
    expect(vertexSoftness(couch, 'fabric', [0, 0.45, 0.1]).limit).toBeGreaterThan(0.08);
    expect(vertexSoftness(couch, 'fabric', [0, 0.31, 0.1]).limit).toBe(0);
    expect(vertexSoftness(couch, 'fabric', [0, 0.15, 0.1]).limit).toBe(0);
    expect(vertexSoftness(couch, 'legs', [0.9, 0.05, 0.3]).limit).toBe(0);
    // The box border fades out.
    const region = couch.regions[0]!;
    expect(regionMask(region, [0.885, 0.45, 0.1])).toBe(0);
    expect(regionMask(region, [0.86, 0.45, 0.1])).toBe(1);
  });

  it('keeps the bed frame rigid and the pillows soft; rigid props have no profile', () => {
    const bed = softProfileFor('furniture.bed_double')!;
    expect(vertexSoftness(bed, 'frame', [0, 0.5, 0]).limit).toBe(0);
    expect(vertexSoftness(bed, 'pillows', [0.38, 0.74, -0.71]).kind).toBe('pillow');
    expect(vertexSoftness(bed, 'sheet', [0, 0.54, 0]).kind).toBe('mattress');
    expect(softProfileFor('prop.stool')).toBeNull();
    expect(softProfileFor('furniture.tv_unit')).toBeNull();
  });

  it('finds what supports an anchor', () => {
    expect(supportAt(softProfileFor('furniture.couch_3seat')!, [0.587, 0.45, 0.08])?.kind).toBe('cushion');
    expect(supportAt(softProfileFor('furniture.bed_double')!, [0.38, 0.58, -0.15])?.kind).toBe('mattress');
    expect(supportAt(softProfileFor('prop.bean_bag')!, [0, 0.34, 0.06])?.kind).toBe('beanbag');
  });

  it('reads the prop settings (absent = on, 1)', () => {
    expect(softSettingsOf({})).toEqual({ enabled: true, amount: 1 });
    expect(softAmountOf({ soft: { enabled: false, amount: 1 } })).toBe(0);
    expect(softAmountOf({ soft: { amount: 5 } })).toBe(2);
  });
});

describe('soft furniture deformation (QR8)', () => {
  it('sinks deeper with more weight and more softness', () => {
    const neutral = seatSink('cushion', 1, bodyMass({}));
    const heavy = seatSink('cushion', 1, bodyMass({ weight: 1 }));
    const slim = seatSink('cushion', 1, bodyMass({ weight: -1 }));
    expect(neutral).toBeCloseTo(0.045, 3);
    expect(heavy).toBeGreaterThan(neutral);
    expect(slim).toBeLessThan(neutral);
    expect(seatSink('cushion', 0.5, 1)).toBeLessThan(neutral);
    expect(seatSink('beanbag', 1, 1)).toBeGreaterThan(neutral);
    expect(seatSink('cushion', 1, 1, 0)).toBe(0);
  });

  it('dents under a pressing sphere, by at most the limit, with a bulge around', () => {
    const p = plate(40, 1, 0.45, 0.06);
    const press = 0.04;
    const moved = deformSoftMesh(p.data, [sphere(0, 0.45 + 0.1 - press, 0, 0.1)], 1, p.positions, p.normals, p.state);
    expect(moved).toBeGreaterThan(10);
    expect(minY(p.positions)).toBeCloseTo(0.45 - press, 3);
    expect(maxY(p.positions)).toBeGreaterThan(0.45 + 0.0005);
    expect(maxY(p.positions)).toBeLessThan(0.45 + press);
    // Deeper than the limit: capped.
    const q = plate(40, 1, 0.45, 0.02);
    deformSoftMesh(q.data, [sphere(0, 0.45 + 0.1 - 0.05, 0, 0.1)], 1, q.positions, q.normals, q.state);
    expect(minY(q.positions)).toBeCloseTo(0.43, 3);
  });

  it('dents deeper for a heavier (deeper sunk) body and not at all for a rigid surface', () => {
    const light = plate(40, 1, 0.45, 0.1);
    const heavy = plate(40, 1, 0.45, 0.1);
    const s = seatSink('cushion', 1, bodyMass({}));
    const sh = seatSink('cushion', 1, bodyMass({ weight: 1 }));
    deformSoftMesh(light.data, sitImprint(1, s).map((x) => ({ ...x, a: [x.a[0], x.a[1] + 0.45, x.a[2]], b: [x.b[0], x.b[1] + 0.45, x.b[2]] })), 1, light.positions, light.normals, light.state);
    deformSoftMesh(heavy.data, sitImprint(1, sh).map((x) => ({ ...x, a: [x.a[0], x.a[1] + 0.45, x.a[2]], b: [x.b[0], x.b[1] + 0.45, x.b[2]] })), 1, heavy.positions, heavy.normals, heavy.state);
    expect(0.45 - minY(heavy.positions)).toBeGreaterThan(0.45 - minY(light.positions));
    const rigid = plate(10, 1, 0.45, 0);
    expect(deformSoftMesh(rigid.data, [sphere(0, 0.5, 0, 0.1)], 1, rigid.positions, rigid.normals, rigid.state)).toBe(0);
    expect(minY(rigid.positions)).toBeCloseTo(0.45, 6);
  });

  it('puts every vertex back when the body leaves', () => {
    const p = plate(20, 1, 0.45, 0.06);
    deformSoftMesh(p.data, [sphere(0, 0.52, 0, 0.1)], 1, p.positions, p.normals, p.state);
    expect(minY(p.positions)).toBeLessThan(0.45);
    deformSoftMesh(p.data, [], 1, p.positions, p.normals, p.state);
    expect(Array.from(p.positions)).toEqual(Array.from(p.data.rest));
    expect(Array.from(p.normals)).toEqual(Array.from(p.data.normals));
  });

  it('recovers over the window: 1 at the moment of leaving, monotone, 0 at the end', () => {
    expect(recovery(0)).toBe(1);
    expect(recovery(-1)).toBe(1);
    let last = 1;
    for (let u = 0.1; u < 4; u += 0.1) {
      const r = recovery(u);
      expect(r).toBeLessThanOrEqual(last + 1e-9);
      last = r;
    }
    expect(recovery(0.5)).toBeGreaterThan(0.2);
    expect(recovery(4)).toBe(0);
    expect(recovery(2, 0.35)).toBeGreaterThan(recovery(2));
    expect(recoveryWindow('beanbag')).toBeGreaterThan(recoveryWindow('cushion'));
  });

  it('measures the dent at a point (the blanket floor)', () => {
    expect(dentAt([0, 0.54, 0], [sphere(0, 0.6, 0, 0.1)], 0.08)).toBeCloseTo(0.04, 5);
    expect(dentAt([0.5, 0.54, 0], [sphere(0, 0.6, 0, 0.1)], 0.08)).toBe(0);
    expect(dentAt([0, 0.54, 0], [sphere(0, 0.6, 0, 0.1, 0.5)], 0.08)).toBeCloseTo(0.02, 5);
  });
});

describe('soft furniture tessellation (QR8)', () => {
  it('splits a big quad until its edges are short, keeping the vertices and interpolating attributes', () => {
    const position = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]);
    const uv = Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1]);
    const out = tessellate({ position, attributes: [{ name: 'uv', array: uv, itemSize: 2 }], index: Uint32Array.from([0, 2, 1, 0, 3, 2]) }, () => 0.2);
    expect(out.index.length / 3).toBeGreaterThan(32);
    expect(Array.from(out.position.subarray(0, 12))).toEqual(Array.from(position));
    for (let t = 0; t < out.index.length; t += 3) {
      const p = [0, 1, 2].map((k) => out.index[t + k]!);
      for (let k = 0; k < 3; k++) {
        const a = p[k]!;
        const b = p[(k + 1) % 3]!;
        const len = Math.hypot(out.position[a * 3]! - out.position[b * 3]!, out.position[a * 3 + 2]! - out.position[b * 3 + 2]!);
        expect(len).toBeLessThanOrEqual(0.2 + 1e-6);
      }
    }
    // UV follows the position on this plane (u = x, v = z).
    const uvs = out.attributes[0]!.array;
    for (let i = 0; i < out.position.length / 3; i++) {
      expect(uvs[i * 2]!).toBeCloseTo(out.position[i * 3]!, 5);
      expect(uvs[i * 2 + 1]!).toBeCloseTo(out.position[i * 3 + 2]!, 5);
    }
  });

  it('keeps the area and splits rigid neighbours only where they share an edge (no cracks)', () => {
    // Two triangles side by side: only the left one is soft.
    const position = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
    const out = tessellate({ position, attributes: [], index: Uint32Array.from([0, 2, 1, 1, 2, 3]) }, (a, b, c) => ((a[0] + b[0] + c[0]) / 3 < 0.5 ? 0.3 : 0));
    let area = 0;
    for (let t = 0; t < out.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => out.index[t + k]! * 3);
      const ux = out.position[b! ]! - out.position[a!]!;
      const uz = out.position[b! + 2]! - out.position[a! + 2]!;
      const vx = out.position[c!]! - out.position[a!]!;
      const vz = out.position[c! + 2]! - out.position[a! + 2]!;
      area += Math.abs(ux * vz - uz * vx) / 2;
    }
    expect(area).toBeCloseTo(1, 6);
    // Every edge on the shared diagonal (x + z = 1) is used by two triangles (watertight).
    const uses = new Map<string, number>();
    for (let t = 0; t < out.index.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = out.index[t + k]!;
        const b = out.index[t + ((k + 1) % 3)]!;
        const onDiag = (i: number): boolean => Math.abs(out.position[i * 3]! + out.position[i * 3 + 2]! - 1) < 1e-6;
        if (!onDiag(a) || !onDiag(b)) continue;
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    }
    expect(uses.size).toBeGreaterThan(1);
    for (const n of uses.values()) expect(n).toBe(2);
  });
});

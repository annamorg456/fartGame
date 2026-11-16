import { describe, expect, it } from 'vitest';
import type { Capsule } from '../proxy/capsules.ts';
import {
  bulgeAmplitude, type ContactPrimitive, deformPoint, dentLimit, MAX_CONTACTS, penetration, ringWidth, selectContacts, SOFT_DEPTH,
  type Vec3,
} from './contacts.ts';
import { packSoftFrame, SOFT_TEXELS } from './deform.ts';
import { computeRegionWeights, REGION_COUNT, SOFT_REGIONS, transferRegionWeights } from './regions.ts';
import { REGION_DYNAMICS, regionGains, SAMPLE_RATE, SecondaryMotion, springOffset1 } from './secondaryMotion.ts';

const H = 1 / SAMPLE_RATE;
const glute = REGION_DYNAMICS.glute;

/** Anchor height of a landing: falls at 2 m/s, stops at `stop` seconds, then rests. */
const landing = (stop: number) => (t: number): number => (t < stop ? -2 * (t - stop) : 0);

function windowAt(f: (t: number) => number, end: number): number[] {
  const out: number[] = [];
  for (let i = 18; i >= 0; i--) out.push(f(end - i * H));
  return out;
}

describe('secondary motion filter', () => {
  it('leaves still and steadily moving anchors alone', () => {
    expect(springOffset1(Array(19).fill(0.4), H, glute)).toBe(0);
    const steady = Array.from({ length: 19 }, (_, i) => 1.4 * i * H);
    expect(Math.abs(springOffset1(steady, H, glute))).toBeLessThan(1e-9);
  });

  it('overshoots after a landing and settles within 0.5 s', () => {
    const f = landing(0);
    const trace: number[] = [];
    for (let t = 0; t <= 0.55 + 1e-9; t += H) trace.push(springOffset1(windowAt(f, t), H, glute));
    const peak = Math.max(...trace.map(Math.abs));
    // The flesh keeps going down when the anchor stops.
    expect(Math.min(...trace)).toBeLessThan(0);
    expect(peak).toBeGreaterThan(0.005);
    const after = trace.slice(Math.round(0.5 / H));
    for (const v of after) expect(Math.abs(v)).toBeLessThan(0.05 * peak);
  });

  it('is a pure function of the scene time (any evaluation order, any cache state)', () => {
    const sampler = (t: number, out: Float32Array): void => {
      out.fill(0);
      for (let r = 0; r < REGION_COUNT; r++) out[r * 3 + 1] = landing(1)(t) + 0.01 * Math.sin(7 * t + r);
    };
    const times = Array.from({ length: 60 }, (_, i) => 0.7 + i / 61);
    const forward = new SecondaryMotion();
    const a = times.map((t) => Array.from(forward.offsetsAt(t, sampler, new Float32Array(REGION_COUNT * 3))));
    const shuffled = new SecondaryMotion();
    const order = [...times.keys()].sort((x, y) => ((x * 7919) % 61) - ((y * 7919) % 61));
    const b: number[][] = [];
    for (const i of order) b[i] = Array.from(shuffled.offsetsAt(times[i]!, sampler, new Float32Array(REGION_COUNT * 3)));
    expect(b).toEqual(a);
  });

  it('samples about one new pose per grid step while playing', () => {
    let calls = 0;
    const motion = new SecondaryMotion();
    const sampler = (t: number, out: Float32Array): void => {
      calls++;
      out.fill(t);
    };
    const out = new Float32Array(REGION_COUNT * 3);
    motion.offsetsAt(2, sampler, out);
    const first = calls;
    for (let frame = 1; frame <= 60; frame++) motion.offsetsAt(2 + frame / 60, sampler, out);
    expect(first).toBeLessThanOrEqual(20);
    expect(calls - first).toBeLessThanOrEqual(31);
  });

  it('follows the body: heavier moves more, muscular less, firm glutes less', () => {
    const glutes = SOFT_REGIONS.indexOf('glute_l');
    const base = regionGains({}, 'female', 0.35)[glutes]!;
    expect(regionGains({ weight: 1 }, 'female', 0.35)[glutes]!).toBeGreaterThan(base);
    expect(regionGains({ muscle: 1 }, 'female', 0.35)[glutes]!).toBeLessThan(base);
    expect(regionGains({ gluteFirmness: 1 }, 'female', 0.35)[glutes]!).toBeLessThan(base);
    expect(regionGains({}, 'female', 0)[glutes]).toBe(0);
  });
});

/** UV sphere: positions, unit normals and triangles. */
function sphere(radius: number, center: Vec3, rings = 48, segments = 96): { p: Vec3[]; n: Vec3[]; tri: number[] } {
  const p: Vec3[] = [];
  const n: Vec3[] = [];
  for (let i = 0; i <= rings; i++) {
    const th = (i / rings) * Math.PI;
    for (let j = 0; j < segments; j++) {
      const ph = (j / segments) * 2 * Math.PI;
      const d: Vec3 = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      n.push(d);
      p.push([center[0] + d[0] * radius, center[1] + d[1] * radius, center[2] + d[2] * radius]);
    }
  }
  const tri: number[] = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * segments + j;
      const b = i * segments + ((j + 1) % segments);
      const c = a + segments;
      const d = b + segments;
      tri.push(a, c, b, b, c, d);
    }
  }
  return { p, n, tri };
}

function volume(p: readonly Vec3[], tri: readonly number[]): number {
  let v = 0;
  for (let i = 0; i < tri.length; i += 3) {
    const a = p[tri[i]!]!;
    const b = p[tri[i + 1]!]!;
    const c = p[tri[i + 2]!]!;
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return Math.abs(v);
}

const seat: ContactPrimitive = { kind: 'plane', point: [0, 0, 0], normal: [0, 1, 0], radius: 0, extent: 1, source: 'surface' };

describe('contact deformation', () => {
  it('dents soft tissue up to its limit and bony areas barely', () => {
    const [c] = selectContacts([seat], [{ id: 'pelvis', a: [-0.1, 0.09, 0], b: [0.1, 0.09, 0], radius: 0.1 }]);
    expect(c).toBeDefined();
    const shallow = deformPoint([0, -0.01, 0], [0, -1, 0], 1, [c!]);
    expect(shallow.p[1]).toBeCloseTo(0, 6);
    const deep = deformPoint([0, -0.05, 0], [0, -1, 0], 1, [c!]);
    expect(deep.p[1]).toBeCloseTo(-0.05 + SOFT_DEPTH, 6);
    const bony = deformPoint([0, -0.05, 0], [0, -1, 0], 0, [c!]);
    expect(bony.p[1]).toBeCloseTo(-0.05 + dentLimit(0, 1), 6);
    // Another body part far below the seat (legs under the edge) is not part of the contact.
    expect(deformPoint([0, -0.2, 0], [0, -1, 0], 1, [c!]).p[1]).toBeCloseTo(-0.2, 6);
    // Outside the pressed area nothing moves.
    expect(deformPoint([2, -0.01, 0], [0, -1, 0], 1, [c!]).p[0]).toBe(2);
  });

  it('preserves volume with the bulge ring and never clips into the seat', () => {
    const R = 0.1;
    const d = 0.02;
    const mesh = sphere(R, [0, R - d, 0]);
    const contacts = selectContacts([seat], [{ id: 'ball', a: [0, R - d, 0], b: [0, R - d, 0], radius: R }]);
    expect(contacts[0]!.depth).toBeCloseTo(d, 6);
    const deformed = mesh.p.map((p, i) => deformPoint(p, mesh.n[i]!, 1, contacts).p);
    for (const p of deformed) expect(p[1]).toBeGreaterThan(-1e-9);
    const cap = (Math.PI * d * d * (3 * R - d)) / 3;
    const before = volume(mesh.p, mesh.tri);
    const after = volume(deformed, mesh.tri);
    const flattened = volume(mesh.p.map((p, i) => deformPoint(p, mesh.n[i]!, 1, contacts.map((c) => ({ ...c, bulge: 0 }))).p), mesh.tri);
    // Without the ring the dent loses about the cap volume; with it the loss is mostly made up.
    expect(before - flattened).toBeGreaterThan(0.7 * cap);
    expect(Math.abs(after - before)).toBeLessThan(0.25 * cap);
  });

  it('bulge amplitude matches the dent volume formula', () => {
    const depth = 0.02;
    const ring = ringWidth(depth);
    expect(ring).toBeCloseTo(0.05, 9);
    expect(bulgeAmplitude(depth, ring)).toBeCloseTo((depth * depth) / (1.125 * ring), 12);
    expect(bulgeAmplitude(0, ring)).toBe(0);
  });

  it('selects the deepest primitives that touch the body, at most 8', () => {
    const body: Capsule[] = [{ id: 'spine', a: [0, 0.9, 0], b: [0, 1.3, 0], radius: 0.12 }];
    const spheres: ContactPrimitive[] = Array.from({ length: 12 }, (_, i) => ({
      kind: 'sphere', point: [0.12 + 0.04 + 0.005 * i - 0.02, 1.1, 0], normal: [0, 1, 0], radius: 0.04, extent: 0, source: `s${i}`,
    }));
    const floor: ContactPrimitive = { kind: 'plane', point: [0, 0, 0], normal: [0, 1, 0], radius: 0, extent: 1000, source: 'floor' };
    const far: ContactPrimitive = { kind: 'sphere', point: [1, 1.1, 0], normal: [0, 1, 0], radius: 0.04, extent: 0, source: 'far' };
    const picked = selectContacts([floor, far, ...spheres], body);
    expect(picked).toHaveLength(MAX_CONTACTS);
    expect(picked.map((c) => c.source)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7']);
    expect(penetration(floor, body)).toBeLessThan(-0.5);
    for (let i = 1; i < picked.length; i++) expect(picked[i]!.depth).toBeLessThanOrEqual(picked[i - 1]!.depth);
  });

  it('packs the frame behind a magic header', () => {
    const tail = new Float32Array(SOFT_TEXELS * 4);
    const offsets = new Float32Array(REGION_COUNT * 3).fill(0.01);
    const contacts = selectContacts([seat], [{ id: 'pelvis', a: [-0.1, 0.09, 0], b: [0.1, 0.09, 0], radius: 0.1 }]);
    packSoftFrame(tail, { offsets, contacts, dentScale: 1.2 });
    expect(tail[0]).toBe(7389);
    expect(tail[1]).toBe(1);
    expect(tail[3]).toBeCloseTo(1.2, 6);
    expect(tail[4]).toBeCloseTo(0.01, 6);
  });
});

describe('soft regions', () => {
  const joints: Record<string, Vec3> = {
    pelvis: [0, 0.86, 0.02], spine_01: [0, 0.93, -0.02], spine_02: [0, 1.0, 0], spine_03: [0, 1.09, 0.01], head: [0, 1.5, 0.04],
    thigh_l: [0.1, 0.85, 0.02], calf_l: [0.14, 0.47, 0.05], thigh_r: [-0.1, 0.85, 0.02], calf_r: [-0.14, 0.47, 0.05],
    upperarm_l: [0.16, 1.3, 0.02], lowerarm_l: [0.32, 1.12, 0.03], upperarm_r: [-0.16, 1.3, 0.02], lowerarm_r: [-0.32, 1.12, 0.03],
    clavicle_l: [0.02, 1.32, 0.02], clavicle_r: [-0.02, 1.32, 0.02],
  };
  const boneNames = Object.keys(joints);
  const bone = (name: string): number => boneNames.indexOf(name);

  it('finds the glutes, the belly and the thighs from bone weights and position', () => {
    const verts: Array<{ p: Vec3; b: string }> = [
      { p: [0.085, 0.8, -0.1], b: 'pelvis' }, // behind the left hip
      { p: [0, 0.97, 0.12], b: 'spine_01' }, // front of the belly
      { p: [0.12, 0.67, 0.03], b: 'thigh_l' }, // mid left thigh
      { p: [0, 1.5, -0.05], b: 'head' }, // back of the head: nothing
    ];
    const weights = computeRegionWeights({
      positions: verts.flatMap((v) => v.p), skinIndex: verts.flatMap((v) => [bone(v.b), 0, 0, 0]),
      skinWeight: verts.flatMap(() => [1, 0, 0, 0]), boneNames, joints,
    });
    const region = (v: number): string => SOFT_REGIONS[weights[v * 4 + 1]!]!;
    expect(region(0)).toBe('glute_l');
    expect(weights[0]!).toBeGreaterThan(0.5);
    expect(region(1)).toBe('belly');
    expect(region(2)).toBe('thigh_l');
    expect(weights[3 * 4]!).toBe(0);
    for (let v = 0; v < verts.length; v++) expect(weights[v * 4]! + weights[v * 4 + 2]!).toBeLessThanOrEqual(1 + 1e-6);
  });

  it('gives garments the weights of the nearest body vertex', () => {
    const body = new Float32Array([0, 0, 0, 1, 0, 0]);
    const weights = new Float32Array([0.75, 1, 0, 0, 0.5, 5, 0, 0]);
    const out = transferRegionWeights(body, weights, [0.02, 0.01, 0, 0.97, 0, 0.02, 5, 5, 5]);
    expect(Array.from(out.subarray(0, 4))).toEqual([0.75, 1, 0, 0]);
    expect(Array.from(out.subarray(4, 8))).toEqual([0.5, 5, 0, 0]);
    expect(Array.from(out.subarray(8, 12))).toEqual([0, 0, 0, 0]);
  });
});

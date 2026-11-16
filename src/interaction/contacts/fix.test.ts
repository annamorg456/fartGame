import { describe, expect, it } from 'vitest';
import { type ContactFixLayer, keysFromFrames, mergeRun, sampleContactFix } from './layer.ts';
import type { ContactProxy, Vec3 } from './proxies.ts';
import { type BodyInput, describeSpan, frameHits, type Hit, mergeSpans } from './scan.ts';
import { easeChannel, smoothCorrections } from './smooth.ts';
import { type FrameCorrection, MAX_ROOT, type PoseSnapshot, solveFrame } from './solve.ts';

const sphere = (id: string, at: Vec3, radius: number, extra: Partial<ContactProxy> = {}): ContactProxy => ({
  id, region: 'glute', soft: true, correction: 'root', label: 'glutes', a: at, b: at, radius, ...extra,
});

const body = (id: string, proxies: ContactProxy[], inScope = true, attachedTo: string | null = null): BodyInput => ({
  id, name: id, proxies, scale: 1, inScope, attachedTo,
});

const POSE: PoseSnapshot = { joints: {}, world: {}, parentWorld: {}, scale: 1 };

describe('scan', () => {
  it('finds a body pressed into another; the one on top takes the whole-body move', () => {
    const lower = body('lower', [sphere('chest', [0, 1, 0], 0.13, { region: 'chest', soft: false, correction: 'spine', label: 'chest' })]);
    const upper = body('upper', [sphere('glute_l', [0, 1.15, 0], 0.08)], true, 'lower');
    const hits = frameHits({ bodies: [lower, upper], planes: [], meshes: [], stackedOn: (a, b) => a === 'upper' && b === 'lower' });
    const up = hits.find((h) => h.characterId === 'upper');
    const down = hits.find((h) => h.characterId === 'lower');
    expect(up?.depth).toBeCloseTo(0.06);
    expect(up?.normal[1]).toBeCloseTo(1);
    expect(up?.share).toBe(1);
    expect(down?.share).toBe(0);
    expect(up?.absorbed).toBe(false);
  });

  it('marks shallow soft overlaps as taken by the flesh', () => {
    const a = body('a', [sphere('glute_l', [0, 1, 0], 0.08)]);
    const b = body('b', [sphere('glute_l', [0.14, 1, 0], 0.08)]);
    const hits = frameHits({ bodies: [a, b], planes: [], meshes: [], stackedOn: () => false });
    expect(hits).toHaveLength(2);
    expect(hits.every((h) => h.absorbed && h.share === 0.5)).toBe(true);
  });

  it('merges frames into spans and describes them', () => {
    const hit = { characterId: 'm', proxyId: 'hand_r', part: 'right hand', other: { kind: 'object', id: 'couch', name: 'Couch', soft: false }, depth: 0.04, absorbed: false } as Hit;
    const frames = [0, 1, 2, 5, 6].map((i) => ({ t: i / 30, hits: [{ ...hit, depth: 0.01 * (i + 1) }] }));
    const spans = mergeSpans(frames, 1 / 30);
    expect(spans).toHaveLength(2);
    expect(spans[0]?.end).toBeCloseTo(2 / 30);
    expect(spans[1]?.depth).toBeCloseTo(0.07);
    expect(describeSpan({ ...(spans[0] as NonNullable<typeof spans[0]>), start: 2.1, end: 2.8, depth: 0.04 }, 'Mateo'))
      .toBe("0:02.1–0:02.8 · Mateo's right hand into Couch · 4 cm");
  });
});

describe('solve', () => {
  const plane = (depth: number, extra: Partial<Hit> = {}): Hit => ({
    characterId: 'c', proxyId: 'glute_l', axis: { a: [0, 0.5, 0], b: [0, 0.5, 0] }, part: 'glutes', region: 'glute', soft: true,
    correction: 'root', other: { kind: 'object', id: 'stool', name: 'Stool', soft: false }, depth, normal: [0, 1, 0], point: [0, 0.42, 0],
    along: 0, absorbed: false, share: 1, ...extra,
  });

  it('lifts the body out of a deep overlap, capped at 10 cm', () => {
    expect(solveFrame([plane(0.05)], POSE).correction.root[1]).toBeCloseTo(0.05);
    const deep = solveFrame([plane(0.2)], POSE);
    expect(deep.correction.root[1]).toBeCloseTo(MAX_ROOT);
    expect(deep.unresolved[0]?.reason).toMatch(/10 cm/);
  });

  it('leaves overlaps the flesh takes alone and reports contradictory ones', () => {
    expect(solveFrame([plane(0.02, { absorbed: true })], POSE).correction.root).toEqual([0, 0, 0]);
    const keyed = solveFrame([plane(0.5)], POSE);
    expect(keyed.correction.root).toEqual([0, 0, 0]);
    expect(keyed.unresolved).toHaveLength(1);
  });

  it('moves the lighter part: a hand before a body', () => {
    const hand = plane(0.05, { correction: 'arm_r', other: { kind: 'character', id: 'x', name: 'X', soft: true, correction: 'spine' }, share: 0.5 });
    const torso = plane(0.05, { other: { kind: 'character', id: 'x', name: 'X', soft: false, correction: 'arm_l' }, share: 0.5 });
    // The torso side does not move for a hand; the hand side is solved by its limb (no bones here: reported).
    expect(solveFrame([torso], POSE).correction.root).toEqual([0, 0, 0]);
    expect(solveFrame([hand], POSE).unresolved[0]?.reason).toMatch(/missing bones/);
  });
});

describe('temporal easing of corrections', () => {
  it('eases in before and out after a contact without changing its peak', () => {
    const values: Vec3[] = Array.from({ length: 41 }, (_, i) => (i === 20 ? [0, 0.05, 0] : [0, 0, 0]));
    const eased = easeChannel(values, 1 / 30, 0.3);
    expect(eased[20]?.[1]).toBeCloseTo(0.05);
    expect(eased[15]?.[1] ?? 0).toBeGreaterThan(0);
    expect(eased[15]?.[1] ?? 1).toBeLessThan(0.05);
    expect(eased[25]?.[1]).toBeCloseTo(eased[15]?.[1] ?? 0);
    expect(eased[5]?.[1]).toBe(0);
    // Monotonic ramp: no popping.
    for (let i = 11; i <= 20; i++) expect(eased[i]?.[1] ?? 0).toBeGreaterThanOrEqual(eased[i - 1]?.[1] ?? 0);
  });

  it('caps the root move and joint angles', () => {
    const frames: FrameCorrection[] = [{ root: [0, 0.3, 0], bones: { thigh_l: [1, 0, 0] } }];
    const out = smoothCorrections(frames, 1 / 30);
    expect(out[0]?.root[1]).toBeCloseTo(MAX_ROOT);
    expect(out[0]?.bones.thigh_l?.[0]).toBeCloseTo((25 * Math.PI) / 180);
  });
});

describe('Contact fix layer keys', () => {
  const times = Array.from({ length: 31 }, (_, i) => i / 30);
  const frames: FrameCorrection[] = times.map((t) => ({ root: [0, t >= 0.3 && t <= 0.7 ? 0.04 : 0, 0], bones: {} }));

  it('keeps few keys and replays the corrections', () => {
    const keys = keysFromFrames(times, frames);
    expect(keys.length).toBeLessThan(10);
    const layer: ContactFixLayer = { enabled: true, strength: 1, range: [0, 1], keys, unresolved: [] };
    expect(sampleContactFix(layer, 0.5)?.root[1]).toBeCloseTo(0.04);
    expect(sampleContactFix(layer, 0.05)).toBeNull();
    expect(sampleContactFix({ ...layer, strength: 0.5 }, 0.5)?.root[1]).toBeCloseTo(0.02);
    expect(sampleContactFix({ ...layer, enabled: false }, 0.5)).toBeNull();
  });

  it('a re-run replaces keys inside its range and keeps the rest', () => {
    const old: ContactFixLayer = { enabled: false, strength: 0.7, range: [0, 4], keys: [{ t: 0.5, root: [0, 0.01, 0] }, { t: 3, root: [0, 0.02, 0] }], unresolved: [] };
    const merged = mergeRun(old, [{ t: 2.5, root: [0, 0.03, 0] }], [], [2, 4]);
    expect(merged.keys.map((k) => k.t)).toEqual([0.5, 2.5]);
    expect(merged.enabled).toBe(false);
    expect(merged.strength).toBe(0.7);
  });
});

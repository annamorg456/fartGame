import { describe, expect, it } from 'vitest';
import type { FootPlan } from '../../animation/feet/plan.ts';
import { hashSamples, SAMPLE_RATE } from '../dsp.ts';
import { renderSound } from '../presets.ts';
import {
  type CharacterFoley, extractFoley, FOLEY_KIND_CATEGORY, foleyClips, footfalls, seatSound, stepSize,
} from './extract.ts';
import { FOLEY_PRESETS, foleyPresetFor, foleySource } from './library.ts';
import { resolveFoley, storedFoley } from './settings.ts';
import { flatSurfaces, floorSurfaceOf, onRug, surfaceAt } from './surfaces.ts';

const char = (over: Partial<CharacterFoley>): CharacterFoley => ({
  id: 'c1', seed: 0, scale: 1, shod: true, footfalls: [], seats: [], moves: [], blanket: [], landings: [], ...over,
});

describe('foley event extraction (QR10)', () => {
  const plan: FootPlan = {
    l: [
      { kind: 'lock', t0: 0, t1: 0.5, pose: { x: 0, z: 0, yaw: 0 } },
      { kind: 'free', t0: 0.5, t1: 0.9 },
      { kind: 'lock', t0: 0.9, t1: 1.4, pose: { x: 0.6, z: 0, yaw: 0 } },
      { kind: 'step', t0: 1.4, t1: 1.7, from: { x: 0.6, z: 0, yaw: 0 }, to: { x: 0.9, z: 0, yaw: 0 } },
      { kind: 'lock', t0: 1.7, t1: 3, pose: { x: 0.9, z: 0, yaw: 0 } },
    ],
    r: [
      { kind: 'lock', t0: 0, t1: 0.2, pose: { x: 0, z: 0.2, yaw: 0 } },
      { kind: 'free', t0: 0.2, t1: 0.6 },
      { kind: 'lock', t0: 0.6, t1: 3, pose: { x: 0.3, z: 0.2, yaw: 0 } },
    ],
  };

  it('a footstep where each foot lands, not where it already stood', () => {
    const steps = footfalls(plan, 0);
    expect(steps.map((s) => [s.t, s.side])).toEqual([[0.6, 'r'], [0.9, 'l'], [1.7, 'l']]);
    expect(steps[1]).toMatchObject({ x: 0.6, z: 0 });
  });

  it('steps take the surface under the foot: a rug over the floor', () => {
    const rug = { x: 0.6, z: 0, halfW: 0.2, halfD: 0.2, yaw: 0 };
    const events = extractFoley({
      characters: [char({ footfalls: footfalls(plan, 0) })], surfaces: flatSurfaces('tiles', [rug]), end: 5,
    });
    expect(events.map((e) => e.surface)).toEqual(['tiles', 'rug', 'tiles']);
    expect(events.every((e) => e.kind === 'step' && e.shod)).toBe(true);
  });

  it('louder steps when walking briskly, soft on the spot', () => {
    expect(stepSize(1.4, 1)).toBeGreaterThan(stepSize(0.5, 1));
    expect(stepSize(0, 1)).toBeLessThan(stepSize(0.5, 1));
    expect(stepSize(1, 1.3)).toBeGreaterThan(stepSize(1, 0.8));
  });

  it('sitting on a couch creaks, a bed squeaks, a box thumps; the floor makes no furniture sound', () => {
    expect(seatSound({ action: 'sit', seat: 'couch' })?.kind).toBe('creak');
    expect(seatSound({ action: 'lie', seat: 'bed' })?.kind).toBe('squeak');
    expect(seatSound({ action: 'sit', seat: 'beanbag' })?.kind).toBe('beanbag');
    expect(seatSound({ action: 'sit', seat: 'box' })?.kind).toBe('thump');
    expect(seatSound({ action: 'sit', seat: 'floor' })).toBeNull();
    expect(seatSound({ action: 'shift', seat: 'couch' })!.size).toBeLessThan(seatSound({ action: 'sit', seat: 'couch' })!.size);
  });

  it('a stack landing thuds, cloth rustles merge when close, nothing past the end', () => {
    const events = extractFoley({
      characters: [char({
        landings: [{ t: 2, size: 1, position: [0, 0, 0] }],
        moves: [{ t: 1, size: 0.4, position: [0, 0, 0] }, { t: 1.2, size: 0.8, position: [0, 0, 0] }, { t: 9, size: 1, position: [0, 0, 0] }],
      })],
      surfaces: flatSurfaces('wood'), end: 5,
    });
    expect(events.map((e) => [e.kind, e.t])).toEqual([['cloth', 1.2], ['thud', 2]]);
  });

  it('deterministic ids and seeds; clips follow the category volumes and stop when off', () => {
    const input = { characters: [char({ footfalls: footfalls(plan, 0) })], surfaces: flatSurfaces('wood'), end: 5 };
    const a = extractFoley(input);
    expect(extractFoley(input)).toEqual(a);
    const clips = foleyClips(a, resolveFoley({ volumes: { footsteps: 0.5 } }));
    expect(clips).toHaveLength(3);
    expect(clips[0]!.id.startsWith('derived:foley:')).toBe(true);
    expect(clips[0]!.volume).toBeCloseTo(a[0]!.size * 0.5, 3);
    expect(foleyClips(a, resolveFoley({ volumes: { footsteps: 0 } }))).toHaveLength(0);
    expect(foleyClips(a, resolveFoley({ enabled: false }))).toHaveLength(0);
    expect(FOLEY_KIND_CATEGORY.step).toBe('footsteps');
  });

  it('settings store only what differs from the defaults', () => {
    expect(storedFoley(resolveFoley(undefined))).toBeUndefined();
    expect(storedFoley(resolveFoley({ volumes: { cloth: 1.5 }, followCamera: false }))).toEqual({ volumes: { cloth: 1.5 }, followCamera: false });
  });
});

describe('surface lookup (QR10)', () => {
  it('floor materials map to surfaces', () => {
    expect(floorSurfaceOf('texture.floor_oak')).toBe('wood');
    expect(floorSurfaceOf('texture.floor_herringbone')).toBe('wood');
    expect(floorSurfaceOf('texture.floor_carpet')).toBe('carpet');
    expect(floorSurfaceOf('texture.floor_marble')).toBe('tiles');
    expect(floorSurfaceOf('texture.floor_checkerboard')).toBe('tiles');
    expect(floorSurfaceOf('texture.floor_concrete')).toBe('concrete');
    expect(floorSurfaceOf(undefined)).toBe('wood');
  });

  it('a turned rug covers its own footprint', () => {
    const rug = { x: 1, z: 1, halfW: 1, halfD: 0.25, yaw: Math.PI / 2 };
    expect(onRug(rug, 1, 1.8)).toBe(true);
    expect(onRug(rug, 1.8, 1)).toBe(false);
    expect(surfaceAt(flatSurfaces('wood', [rug]), 1, 1.8)).toBe('rug');
    expect(surfaceAt(flatSurfaces('wood', [rug]), 1.8, 1)).toBe('wood');
  });
});

describe('foley sounds (QR10)', () => {
  it('every surface and kind has a preset that renders deterministically, at its length', () => {
    for (const p of FOLEY_PRESETS) {
      const src = { type: 'synth' as const, preset: p.id, params: p.params, seed: 3 };
      const a = renderSound(src);
      expect(hashSamples(renderSound(src)), p.id).toBe(hashSamples(a));
      expect(a.length, p.id).toBe(Math.round(p.params.length * SAMPLE_RATE));
      expect(a.every((v) => Number.isFinite(v)), p.id).toBe(true);
    }
  });

  it('events pick their preset by surface and seat; barefoot steps differ from shod ones', () => {
    expect(foleyPresetFor({ kind: 'step', surface: 'carpet' })).toBe('foley.step.carpet');
    expect(foleyPresetFor({ kind: 'creak', seat: 'chair' })).toBe('foley.creak.chair');
    expect(foleyPresetFor({ kind: 'thump', seat: 'crate' })).toBe('foley.thump.crate');
    const base = { id: 'x', entityId: 'c', kind: 'step' as const, t: 0, position: [0, 0, 0] as [number, number, number], size: 1, seed: 9, surface: 'tiles' as const };
    const shod = renderSound(foleySource({ ...base, shod: true }));
    const bare = renderSound(foleySource({ ...base, shod: false }));
    expect(hashSamples(shod)).not.toBe(hashSamples(bare));
  });
});

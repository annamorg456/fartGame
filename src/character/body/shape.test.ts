import { describe, expect, it } from 'vitest';
import { createCharacter, createEmptyDocument } from '../../document/factory.ts';
import { sceneDocSchema } from '../../document/schema.ts';
import type { CharacterEntity } from '../../document/types.ts';
import { parsePreset, presetLookHash } from '../presets/preset.ts';
import { capsuleRadius } from '../proxy/capsules.ts';
import { BODY_MORPHS, bodyInfluences, DEFAULT_BODY } from './params.ts';
import { archRotations, blendedPostureWeight, pelvisTilt, postureWeight } from './posture.ts';
import {
  GLUTE_KEYS, GLUTE_PRESETS, glutePresetValues, gluteSoftTissue, matchingGlutePreset, SHAPE_KEYS, SHAPE_SLIDERS,
} from './sliders.ts';

describe('BODY2 shaping sliders', () => {
  it('maps every morph slider to its own up/down target pair, all zero at the default', () => {
    const targets = SHAPE_SLIDERS.flatMap((s) => (s.targets ? [...s.targets] : []));
    expect(targets).toHaveLength(36);
    expect(new Set(targets).size).toBe(36);
    for (const t of targets) expect(BODY_MORPHS).toContain(t);
    expect(SHAPE_SLIDERS.filter((s) => !s.targets).map((s) => s.key)).toEqual(['backArch']);
    expect(Object.values(bodyInfluences(DEFAULT_BODY)).every((v) => v === 0)).toBe(true);
    const inf = bodyInfluences({ ...DEFAULT_BODY, gluteLift: 0.7, hipDips: -0.4, torsoLength: 1 });
    expect(inf.glutes_lift).toBeCloseTo(0.7);
    expect(inf.glutes_low).toBe(0);
    expect(inf.hip_dips_filled).toBeCloseTo(0.4);
    expect(inf.hip_dips_deep).toBe(0);
    expect(inf.torso_long).toBe(1);
  });

  it('back arch drives no morph', () => {
    const inf = bodyInfluences({ ...DEFAULT_BODY, backArch: 1 });
    expect(Object.values(inf).every((v) => v === 0)).toBe(true);
  });

  it('presets are plain glute slider sets: listed values, everything else 0', () => {
    const bubble = glutePresetValues('bubble');
    expect(Object.keys(bubble).sort()).toEqual([...GLUTE_KEYS].sort());
    expect(bubble.gluteProjection).toBe(0.8);
    expect(bubble.gluteWidth).toBe(0);
    for (const p of GLUTE_PRESETS) {
      const values = glutePresetValues(p.id);
      expect(Object.values(values).every((v) => v >= -1 && v <= 1)).toBe(true);
      expect(matchingGlutePreset({ ...DEFAULT_BODY, ...values })).toBe(p.id);
    }
    const sets = GLUTE_PRESETS.map((p) => JSON.stringify(glutePresetValues(p.id)));
    expect(new Set(sets).size).toBe(GLUTE_PRESETS.length);
    expect(matchingGlutePreset({ ...DEFAULT_BODY, ...glutePresetValues('heart'), gluteSize: 0.5 })).toBeNull();
  });

  it('firmness sets the glute soft-tissue strength (FLESH1 hook)', () => {
    expect(gluteSoftTissue({ gluteFirmness: 0 })).toBe(1);
    expect(gluteSoftTissue({ gluteFirmness: 1 })).toBe(0.5);
    expect(gluteSoftTissue({ gluteFirmness: -1 })).toBe(1.5);
  });

  it('glute and leg sliders widen the proxy capsules', () => {
    const base = capsuleRadius('pelvis', DEFAULT_BODY, 'female');
    expect(capsuleRadius('pelvis', { ...DEFAULT_BODY, gluteSize: 1 }, 'female')).toBeGreaterThan(base);
    expect(capsuleRadius('shin', { ...DEFAULT_BODY, calves: 1 }, 'male')).toBeGreaterThan(capsuleRadius('shin', DEFAULT_BODY, 'male'));
  });
});

describe('back arch posture', () => {
  it('weights the arch by clip posture', () => {
    expect(postureWeight('stand')).toBe(1);
    expect(postureWeight('kneel')).toBe(1);
    expect(postureWeight('sit')).toBe(0.5);
    expect(postureWeight('lie_front')).toBe(0.5);
    expect(postureWeight('lie_back')).toBe(0);
    expect(postureWeight(undefined)).toBe(1);
    expect(blendedPostureWeight([['stand', 0.5], ['lie_back', 0.5]])).toBeCloseTo(0.5);
    expect(blendedPostureWeight([])).toBe(1);
  });

  it('tilts the pelvis and counter-rotates the spine so the chain above stays level', () => {
    expect(pelvisTilt(1, 1)).toBe(12);
    expect(pelvisTilt(-1, 1)).toBe(-8);
    expect(pelvisTilt(1, 0.5)).toBe(6);
    expect(pelvisTilt(1, 0)).toBe(0);
    for (const [arch, weight] of [[1, 1], [-0.6, 1], [0.8, 0.5]] as const) {
      const r = archRotations(arch, weight);
      const total = r.pelvis + r.spine.reduce((a, [, d]) => a + d, 0);
      expect(total).toBeCloseTo(0, 10);
    }
    expect(archRotations(0, 1)).toEqual({ pelvis: 0, spine: [] });
    expect(archRotations(1, 0)).toEqual({ pelvis: 0, spine: [] });
  });
});

describe('old projects and presets', () => {
  it('loads a character body saved before BODY2 with every new slider at 0', () => {
    const doc = createEmptyDocument('Old', '2026-01-01T00:00:00.000Z');
    const entity = createCharacter('ann', 'female', 'Ann', [0, 0, 0]);
    const old = structuredClone(entity) as unknown as { body: Record<string, number> };
    for (const k of SHAPE_KEYS) delete old.body[k];
    doc.entities.ann = old as unknown as CharacterEntity;
    doc.order = ['ann'];
    const parsed = sceneDocSchema.parse(doc);
    const body = (parsed.entities.ann as CharacterEntity).body;
    for (const k of SHAPE_KEYS) expect(body[k]).toBe(0);
  });

  it('keeps the look hash of a preset that does not use the new sliders', () => {
    const preset = parsePreset({ id: 'preset.test', name: 'Test', sex: 'female', body: { weight: 0.3 } });
    const withZeros = { ...preset, body: { ...preset.body } };
    const withoutShape = { ...preset, body: { ...preset.body } } as typeof preset;
    for (const k of SHAPE_KEYS) delete (withoutShape.body as Partial<typeof preset.body>)[k];
    expect(presetLookHash(withZeros)).toBe(presetLookHash(withoutShape));
    expect(presetLookHash({ ...preset, body: { ...preset.body, gluteSize: 0.5 } })).not.toBe(presetLookHash(preset));
  });
});

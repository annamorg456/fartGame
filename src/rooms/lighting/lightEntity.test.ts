/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Euler, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { evaluateEntity } from '../../animation/timeline/evaluate.ts';
import { sampleNumber } from '../../animation/timeline/sample.ts';
import { type AssetEntry, manifestSchema } from '../../assets/manifest.ts';
import { applyLightPatch, instantiatePresetLights } from '../../document/commands/light.ts';
import { duplicateEntities, removeEntities } from '../../document/commands/entities.ts';
import { createEmptyDocument, createLight, createProp } from '../../document/factory.ts';
import { migrate } from '../../document/migrations.ts';
import { parseProjectValue } from '../../document/serialize.ts';
import { createDocStore } from '../../document/store.ts';
import type { LightEntity, SceneDoc } from '../../document/types.ts';
import { KELVIN_PRESETS, kelvinToSrgb } from './kelvin.ts';
import {
  allocateShadows, areaCompanion, COMPANION_SHARE, flickerFactor, intensityToPercent, lerpPacked, percentToIntensity,
  REFERENCE_INTENSITY,
} from './lightEntity.ts';
import { parsePreset } from './preset.ts';
import { applyPlan, planPresetLights, rotationToward } from './presetsToEntities.ts';

const ASSETS = join(process.cwd(), 'public', 'assets');
const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(ASSETS, 'manifest.json'), 'utf8')));
const byId = new Map(manifest.assets.map((a) => [a.id, a]));
const living = byId.get('room.living') as AssetEntry;
const lampOf = (id: string) => byId.get(id)?.light;
const preset = (id: string) => parsePreset(JSON.parse(readFileSync(join(ASSETS, living.files[`lighting.${id}`] ?? ''), 'utf8')));
const ids = (prefix: string) => {
  let n = 0;
  return () => `${prefix}${String(++n).padStart(4, '0')}`;
};

describe('Kelvin → RGB (fitted blackbody, SPEC §34.2)', () => {
  // Reference: Tanner Helland's fit (sRGB 0–255), within 3 levels; it matches Mitchell Charity's blackbody table closely.
  const reference: Record<number, [number, number, number]> = {
    1800: [255, 126, 0], 2700: [255, 167, 87], 3000: [255, 177, 110], 4000: [255, 206, 166], 5600: [255, 239, 225], 6500: [255, 254, 250],
  };
  it('every preset gives the expected color (candle orange to overcast blue-white)', () => {
    for (const p of KELVIN_PRESETS) {
      const rgb = kelvinToSrgb(p.kelvin).map((v) => v * 255);
      const ref = reference[p.kelvin]!;
      for (let c = 0; c < 3; c++) expect(Math.abs((rgb[c] ?? 0) - ref[c]!)).toBeLessThanOrEqual(3);
    }
    const blueRatio = KELVIN_PRESETS.map((p) => {
      const [r, , b] = kelvinToSrgb(p.kelvin);
      return b / r;
    });
    for (let i = 1; i < blueRatio.length; i++) expect(blueRatio[i]!).toBeGreaterThan(blueRatio[i - 1]!);
  });
});

describe('light parameters', () => {
  it('100% is the per-type reference intensity, on a perceptual curve', () => {
    for (const type of ['sun', 'area', 'spot', 'point', 'practical'] as const) {
      expect(percentToIntensity(type, 100)).toBeCloseTo(REFERENCE_INTENSITY[type]);
      expect(percentToIntensity(type, 50)).toBeCloseTo(REFERENCE_INTENSITY[type] / 4);
      expect(intensityToPercent(type, percentToIntensity(type, 37))).toBeCloseTo(37);
    }
  });

  it('flicker is deterministic, seeded and stays inside 1 − amount … 1', () => {
    const f = { amount: 0.4, speed: 6, seed: 7 };
    const a = Array.from({ length: 200 }, (_, i) => flickerFactor(f, i / 60));
    const b = Array.from({ length: 200 }, (_, i) => flickerFactor(f, i / 60));
    expect(a).toEqual(b);
    for (const v of a) expect(v).toBeGreaterThanOrEqual(0.6 - 1e-9);
    for (const v of a) expect(v).toBeLessThanOrEqual(1);
    expect(new Set(a.map((v) => v.toFixed(4))).size).toBeGreaterThan(20);
    const other = Array.from({ length: 200 }, (_, i) => flickerFactor({ ...f, seed: 8 }, i / 60));
    expect(other).not.toEqual(a);
    expect(flickerFactor(undefined, 3)).toBe(1);
  });

  it('shadow budget: sun first, point lights count 2, the rest is over budget', () => {
    const result = allocateShadows([
      { id: 'p1', type: 'point' }, { id: 's1', type: 'spot' }, { id: 'sun', type: 'sun' }, { id: 'p2', type: 'point' },
    ], 4);
    expect(result.shadowed).toEqual(['sun', 's1', 'p1']);
    expect(result.over).toEqual(['p2']);
    expect(allocateShadows([{ id: 'p2', type: 'point' }], 8).shadowed).toEqual(['p2']);
  });

  it('area companion carries 30% of the light along the normal', () => {
    const c = areaCompanion(10, 2, 1);
    expect(c.areaIntensity).toBeCloseTo(7);
    expect(c.spotIntensity).toBeCloseTo(10 * 2 * COMPANION_SHARE);
    expect(c.back).toBeGreaterThan(0);
  });

  it('packed colors interpolate per channel', () => {
    expect(lerpPacked(0xff0000, 0x0000ff, 0)).toBe(0xff0000);
    expect(lerpPacked(0xff0000, 0x0000ff, 1)).toBe(0x0000ff);
    expect(lerpPacked(0xff0000, 0x0000ff, 0.5)).toBe(0x800080);
    expect(sampleNumber([{ t: 0, value: 0x000000, easing: 'linear' }, { t: 2, value: 0xffffff, easing: 'linear' }], 1, 'rgb')).toBe(0x808080);
  });

  it('patches clamp, keep practicals practical and never aim at themselves', () => {
    const light = createLight('l1', 'spot', 'Spot');
    applyLightPatch(light, { intensity: -5, spot: { angleDeg: 200, aimAt: { targetId: 'l1' } }, color: { mode: 'kelvin', kelvin: 99999 } });
    expect(light.intensity).toBe(0);
    expect(light.spot?.angleDeg).toBe(89);
    expect(light.spot?.aimAt).toBeUndefined();
    expect(light.color).toEqual({ mode: 'kelvin', kelvin: 15000 });
    const lamp = createLight('l2', 'practical', 'Lamp light');
    applyLightPatch(lamp, { type: 'spot' });
    expect(lamp.type).toBe('practical');
  });

  it('rotationToward points −Z at the target', () => {
    const rot = rotationToward([1, 3, 2], [0, 0, 0]);
    const [x, y, z] = rot.map((d) => (d * Math.PI) / 180) as [number, number, number];
    const dir = new Vector3(0, 0, -1).applyEuler(new Euler(x, y, z, 'XYZ'));
    const want = new Vector3(-1, -3, -2).normalize();
    expect(dir.distanceTo(want)).toBeLessThan(1e-3);
  });
});

describe('light tracks (SPEC §35)', () => {
  it('intensity fades over the keys and on/off switches at the exact key', () => {
    const light = createLight('l1', 'point', 'Bulb');
    const tracks = {
      params: {
        'light.intensity': [{ t: 0, value: 20, easing: 'linear' as const }, { t: 2, value: 0, easing: 'linear' as const }],
        'light.on': [{ t: 0, value: 1, easing: 'smooth' as const }, { t: 1.5, value: 0, easing: 'smooth' as const }],
      },
    };
    const at = (t: number) => evaluateEntity(light, tracks, t) as LightEntity;
    expect(at(1).intensity).toBeCloseTo(10);
    expect(at(1.49).on).toBe(true);
    expect(at(1.5).on).toBe(false);
    expect(at(2).intensity).toBe(0);
  });
});

describe('presets → light entities', () => {
  function livingDoc(): SceneDoc {
    const doc = createEmptyDocument('t', '2026-01-01T00:00:00.000Z');
    doc.room = { assetId: 'room.living', surfaces: { floor: { materialId: 'x' }, walls: { paint: '#ffffff', wallpaperId: null, wallpaperColor: '#ffffff' } }, hideCeiling: false };
    const lamp = { ...createProp('lamp000000001', 'furniture.floor_lamp', 'Floor lamp', [1, 0, 1]), roomOwned: true };
    const sofa = { ...createProp('sofa000000001', 'furniture.sofa_02', 'Sofa'), roomOwned: true };
    doc.entities = { [lamp.id]: lamp, [sofa.id]: sofa };
    doc.order = [lamp.id, sofa.id];
    return doc;
  }

  it('Day makes a sun and a window light; every lamp gets its practical light', () => {
    const doc = livingDoc();
    const plan = planPresetLights({ entities: doc.entities, order: doc.order, preset: preset('day'), room: living.room!, lampOf, newId: ids('n') });
    applyPlan(doc, plan);
    const lights = Object.values(doc.entities).filter((e): e is LightEntity => e.kind === 'light');
    expect(lights.map((l) => l.presetSlot).sort()).toEqual(['lamp', 'sun', 'window']);
    const sun = lights.find((l) => l.type === 'sun')!;
    expect(sun.intensity).toBe(preset('day').sun!.intensity);
    expect(sun.presetOwned).toBe(true);
    const lamp = lights.find((l) => l.type === 'practical')!;
    expect(lamp.practical?.propId).toBe('lamp000000001');
    expect(lamp.on).toBe(preset('day').lampsOn);
    expect(doc.order.indexOf(lamp.id)).toBe(doc.order.indexOf('lamp000000001') + 1);
    expect(new Set(doc.order).size).toBe(Object.keys(doc.entities).length);
  });

  it('switching presets updates the same entities, adds the key and removes what the preset lacks', () => {
    const doc = livingDoc();
    applyPlan(doc, planPresetLights({ entities: doc.entities, order: doc.order, preset: preset('day'), room: living.room!, lampOf, newId: ids('a') }));
    const sunId = Object.values(doc.entities).find((e) => e.kind === 'light' && e.type === 'sun')!.id;
    const windowId = Object.values(doc.entities).find((e) => e.kind === 'light' && e.type === 'area')!.id;
    const moody = planPresetLights({ entities: doc.entities, order: doc.order, preset: preset('moody'), room: living.room!, lampOf, newId: ids('b'), previous: preset('day') });
    expect(moody.remove).toEqual([sunId]);
    expect(moody.update.map((u) => u.id)).toContain(windowId);
    expect(moody.add.map((a) => a.presetSlot)).toEqual(['key']);
    expect(moody.edited).toEqual([]);
  });

  it('lists preset lights edited since the previous preset (lamp toggles do not count)', () => {
    const doc = livingDoc();
    applyPlan(doc, planPresetLights({ entities: doc.entities, order: doc.order, preset: preset('day'), room: living.room!, lampOf, newId: ids('a') }));
    const sun = Object.values(doc.entities).find((e): e is LightEntity => e.kind === 'light' && e.type === 'sun')!;
    const lamp = Object.values(doc.entities).find((e): e is LightEntity => e.kind === 'light' && e.type === 'practical')!;
    sun.intensity = 9;
    lamp.on = !lamp.on;
    const again = planPresetLights({ entities: doc.entities, order: doc.order, preset: preset('day'), room: living.room!, lampOf, newId: ids('b'), previous: preset('day') });
    expect(again.edited).toEqual([sun.id]);
  });

  it('a file from before LGT1 migrates and gets the same preset lights, with its old lamp toggles', () => {
    const v3 = { ...livingDoc(), schemaVersion: 3, lighting: { presetId: 'night', intensity: 1, temperatureShiftK: 0, lamps: { lamp000000001: false } } } as unknown as Record<string, unknown>;
    expect((migrate(v3).lighting as { presetLights: boolean }).presetLights).toBe(false);
    const doc = parseProjectValue(v3);
    expect(doc.lighting.presetLights).toBe(false);
    const store = createDocStore(doc);
    const plan = planPresetLights({
      entities: doc.entities, order: doc.order, preset: preset('night'), room: living.room!, lampOf, newId: ids('m'),
      lampsOn: doc.lighting.lamps, missingOnly: true,
    });
    store.amend(instantiatePresetLights, { plan });
    const after = store.store.getState().doc;
    expect(after.lighting.presetLights).toBe(true);
    expect(after.lighting.lamps).toEqual({});
    expect(store.store.getState().canUndo).toBe(false);
    const lamp = Object.values(after.entities).find((e): e is LightEntity => e.kind === 'light' && e.type === 'practical')!;
    expect(lamp.on).toBe(false);
    expect(Object.values(after.entities).some((e) => e.kind === 'light' && e.type === 'area')).toBe(true);
  });

  it('a lamp light goes with its lamp (delete) and follows a duplicated lamp', () => {
    const doc = livingDoc();
    applyPlan(doc, planPresetLights({ entities: doc.entities, order: doc.order, preset: preset('night'), room: living.room!, lampOf, newId: ids('a') }));
    const lampLight = Object.values(doc.entities).find((e): e is LightEntity => e.kind === 'light' && e.type === 'practical')!;
    const store = createDocStore(doc);
    store.dispatch(duplicateEntities, { pairs: [{ from: 'lamp000000001', to: 'lamp000000002' }, { from: lampLight.id, to: 'copylight001' }], offset: [0.5, 0, 0.5] });
    const copy = store.store.getState().doc.entities.copylight001 as LightEntity;
    expect(copy.practical?.propId).toBe('lamp000000002');
    expect(copy.transform.position).toEqual(lampLight.transform.position);
    store.dispatch(removeEntities, { ids: ['lamp000000001'] });
    expect(store.store.getState().doc.entities[lampLight.id]).toBeUndefined();
    expect(store.store.getState().doc.entities.copylight001).toBeDefined();
  });
});

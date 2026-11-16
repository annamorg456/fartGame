import { describe, expect, it } from 'vitest';
import { applyAnimePatch, DEFAULT_ANIME_SETTINGS, resolveAnimeSettings, storedAnimeSettings } from './anime/settings.ts';
import { normalizeRamp, RAMP_SIZE, rampTexels, rampValue } from './anime/ramp.ts';
import { keyDirection, practicalFactor } from './anime/keyLight.ts';
import { isStyleId, styleDefinition } from './registry.ts';
import { jobStyle, projectStyleOf, viewportStyle } from './resolve.ts';

describe('anime settings (ANIME2)', () => {
  it('absent or empty parses to the defaults (the Soft slice of life values)', () => {
    expect(resolveAnimeSettings(undefined)).toEqual(DEFAULT_ANIME_SETTINGS);
    expect(resolveAnimeSettings({})).toEqual(DEFAULT_ANIME_SETTINGS);
    expect(DEFAULT_ANIME_SETTINGS.shading.bands).toBe(3);
    expect(DEFAULT_ANIME_SETTINGS.light.keyMode).toBe('camera');
    expect(DEFAULT_ANIME_SETTINGS.motion.animation).toBe(12);
  });

  it('a partial object keeps its values and defaults the rest', () => {
    const s = resolveAnimeSettings({ shading: { bands: 2, rim: { strength: 1 } }, light: { azimuthDeg: -60 } });
    expect(s.shading.bands).toBe(2);
    expect(s.shading.rim.strength).toBe(1);
    expect(s.shading.rim.width).toBe(DEFAULT_ANIME_SETTINGS.shading.rim.width);
    expect(s.light.azimuthDeg).toBe(-60);
    expect(s.light.ambient).toEqual(DEFAULT_ANIME_SETTINGS.light.ambient);
  });

  it('an invalid group falls back alone', () => {
    const s = resolveAnimeSettings({ shading: { bands: 7 }, light: { elevationDeg: 20 } });
    expect(s.shading).toEqual(DEFAULT_ANIME_SETTINGS.shading);
    expect(s.light.elevationDeg).toBe(20);
  });

  it('patches merge deeply; a band change re-fits thresholds and values; defaults store as absent', () => {
    const two = applyAnimePatch(DEFAULT_ANIME_SETTINGS, { shading: { bands: 2 } });
    expect(two.shading.thresholds).toHaveLength(1);
    expect(two.shading.values).toHaveLength(2);
    const tint = applyAnimePatch(DEFAULT_ANIME_SETTINGS, { light: { ambient: { strength: 1.5 } } });
    expect(tint.light.ambient.strength).toBe(1.5);
    expect(tint.light.ambient.sky).toBe(DEFAULT_ANIME_SETTINGS.light.ambient.sky);
    expect(storedAnimeSettings(applyAnimePatch(DEFAULT_ANIME_SETTINGS, {}))).toBeNull();
    expect(storedAnimeSettings(tint)).not.toBeNull();
  });
});

describe('toon ramp (ANIME2)', () => {
  const spec = (bands: 2 | 3 | 4, edgeSoftness: number) => ({ bands, thresholds: [], values: [], edgeSoftness });

  it('fills thresholds and values evenly for 2, 3 and 4 bands', () => {
    expect(normalizeRamp(spec(2, 0))).toEqual({ thresholds: [0.5], values: [0, 1] });
    expect(normalizeRamp(spec(4, 0)).thresholds).toHaveLength(3);
    expect(normalizeRamp({ bands: 3, thresholds: [0.6, 0.2], values: [0, 0.5, 1], edgeSoftness: 0 }).thresholds).toEqual([0.6, 0.6]);
  });

  it('a hard ramp has exactly its band values; softness blends around the edges only', () => {
    const hard = { bands: 3 as const, thresholds: [0.2, 0.5], values: [0, 0.6, 1], edgeSoftness: 0 };
    expect(rampValue(hard, 0.1)).toBe(0);
    expect(rampValue(hard, 0.3)).toBe(0.6);
    expect(rampValue(hard, 0.9)).toBe(1);
    const soft = { ...hard, edgeSoftness: 1 };
    expect(rampValue(soft, 0.2)).toBeCloseTo(0.3, 5);
    expect(rampValue(soft, 0.35)).toBeCloseTo(0.6, 5);
    const texels = rampTexels(hard);
    expect(texels).toHaveLength(RAMP_SIZE * 4);
    const distinct = new Set<number>();
    for (let i = 0; i < RAMP_SIZE; i++) distinct.add(texels[i * 4]!);
    expect([...distinct].sort((a, b) => a - b)).toEqual([0, 153, 255]);
    for (const bands of [2, 3, 4] as const) {
      const t = rampTexels(spec(bands, 0));
      const values = new Set<number>();
      for (let i = 0; i < RAMP_SIZE; i++) values.add(t[i * 4]!);
      expect(values.size).toBe(bands);
    }
  });
});

describe('style resolution (ANIME2)', () => {
  it('project style: absent or unknown = Standard', () => {
    expect(projectStyleOf(undefined)).toBe('standard');
    expect(projectStyleOf({})).toBe('standard');
    expect(projectStyleOf({ style: 'anime' })).toBe('anime');
    expect(isStyleId('toon')).toBe(false);
    expect(styleDefinition('standard').variant).toBe('standard');
    expect(styleDefinition('anime').variant).toBe('toon');
  });

  it('Solid is always Standard; jobs take the project style unless they pick one', () => {
    expect(viewportStyle('solid', 'anime')).toBe('standard');
    expect(viewportStyle('preview', 'anime')).toBe('anime');
    expect(viewportStyle('final', 'standard')).toBe('standard');
    expect(jobStyle('project', 'anime')).toBe('anime');
    expect(jobStyle(undefined, 'standard')).toBe('standard');
    expect(jobStyle('standard', 'anime')).toBe('standard');
  });
});

describe('anime key light (ANIME2)', () => {
  it('camera mode is relative to the shot; world mode ignores the camera', () => {
    const fromCamera = keyDirection('camera', 0, 0, [0, 0, -1], null);
    expect(fromCamera[2]).toBeCloseTo(1, 6);
    const turned = keyDirection('camera', 0, 0, [1, 0, 0], null);
    expect(turned[0]).toBeCloseTo(-1, 6);
    const up = keyDirection('world', 90, 90, [1, 0, 0], null);
    expect(up[1]).toBeCloseTo(1, 3);
    expect(Math.hypot(...keyDirection('camera', 35, 40, [0.3, -0.2, -0.9], null))).toBeCloseTo(1, 6);
    expect(keyDirection('scene', 0, 0, null, [0, 2, 0])).toEqual([0, 1, 0]);
    expect(practicalFactor('off', 0.5)).toBe(0);
    expect(practicalFactor('fill', 0.35)).toBe(0.35);
  });
});

describe('drawn effects (follow-up #43)', () => {
  it('Anime draws fart clouds, wisps and stink lines as drawings; Standard keeps them soft', () => {
    expect(styleDefinition('anime').effects).toBe('drawn');
    expect(styleDefinition('standard').effects).toBe('soft');
  });
});

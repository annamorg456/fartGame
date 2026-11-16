import { MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, Scene, Mesh, PlaneGeometry, ShaderLib, ShadowMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { addShaderPatch } from '../../character/materials/shaderPatch.ts';
import { setAnimeSettings } from '../../document/commands/render/anime.ts';
import { createDocStore } from '../../document/store.ts';
import { keyAngles, keyDirection } from '../../style/anime/keyLight.ts';
import { resolveAnimeSettings } from '../../style/anime/settings.ts';
import { glossOf, highlightEdges, inHighlight, matchedAmbient, shadowEdge, toonShadowBias } from '../../style/anime/toon.ts';
import '../lighting/stableShadows.ts';
import { applyStyle, restoreStyle } from './swap.ts';
import { roleKeepsPatch, toonMaterialParams, toonRole } from './toonRoles.ts';
import { createToonMaterialUniform, toonPatchFor } from './toonShader.ts';
import { variantFor } from './variants.ts';

describe('toon role table (ANIME3, §46.3)', () => {
  it('keeps vertex and cull for every styled role, albedo for drawn roles, normal only with surface detail', () => {
    for (const role of ['skin', 'eye', 'hair', 'garment', 'prop', 'room', 'glass', 'blanket'] as const) {
      expect(roleKeepsPatch('toon', role, 'ss-mask', 'cull', false)).toBe(true);
      expect(roleKeepsPatch('toon', role, 'ss-subdiv', 'vertex', false)).toBe(true);
      expect(roleKeepsPatch('toon', role, 'ss-garment', 'albedo', false)).toBe(true);
      expect(roleKeepsPatch('toon', role, 'ss-wrinkle', 'normal', false)).toBe(false);
      expect(roleKeepsPatch('toon', role, 'ss-wrinkle', 'normal', true)).toBe(true);
      expect(roleKeepsPatch('toon', role, 'ss-skin', 'lighting', true)).toBe(false);
    }
    expect(roleKeepsPatch('outline', 'skin', 'ss-skin-tint', 'albedo', false)).toBe(false);
    expect(roleKeepsPatch('outline', 'skin', 'ss-mask', 'cull', false)).toBe(true);
  });

  it('keeps the dark-mouth rule on the mouth only, drops the eye detail lighting', () => {
    expect(roleKeepsPatch('toon', 'mouth', 'ss-mouth-interior', 'lighting', false)).toBe(true);
    expect(roleKeepsPatch('toon', 'skin', 'ss-mouth-interior', 'lighting', false)).toBe(false);
    expect(roleKeepsPatch('toon', 'eye', 'ss-eye-detail', 'lighting', false)).toBe(false);
  });

  it('has floors, flat brows, rims and gloss highlights per role; unstyled roles have no conversion', () => {
    expect(toonMaterialParams('eye', 1)).toEqual([0.85, 0, 0, 0]);
    expect(toonMaterialParams('brow', 1)).toEqual([0.6, 1, 0, 0]);
    expect(toonMaterialParams('prop', 1)[3]).toBe(1);
    expect(toonMaterialParams('furniture', 0.5)[3]).toBe(0.5);
    expect(toonMaterialParams('garment', 1)[3]).toBe(0);
    expect(toonMaterialParams('room', 1)[2]).toBe(0);
    expect(toonRole('particle')).toBeNull();
    expect(toonRole('backdrop')).toBeNull();
    expect(toonRole('helper')).toBeNull();
    expect(toonRole('skin')?.define).toBe('SS_TOON_SKIN');
    expect(toonRole('glass')?.define).toBe('SS_TOON_GLASS');
  });
});

describe('toon math (ANIME3)', () => {
  it('highlight threshold grows with size and is crisp at softness 0', () => {
    const [lo0, hi0] = highlightEdges(0.08, 0);
    const [lo1] = highlightEdges(0.5, 0);
    expect(lo1).toBeLessThan(lo0);
    expect(hi0).toBeLessThanOrEqual(1);
    expect(hi0 - lo0).toBeLessThan(0.002);
    expect(inHighlight(1, 0.08, 0.3)).toBe(true);
    expect(inHighlight(0.9, 0.08, 0.3)).toBe(false);
    expect(inHighlight(0.9, 0.5, 0.3)).toBe(true);
    expect(highlightEdges(Number.NaN, 0).every(Number.isFinite)).toBe(true);
  });

  it('shadow edge, gloss and bias', () => {
    const [a, b] = shadowEdge(0);
    expect(b - a).toBeCloseTo(0.04, 6);
    expect(shadowEdge(1)).toEqual([0, 1]);
    expect(glossOf(0.2)).toBe(1);
    expect(glossOf(0.6)).toBe(0);
    expect(glossOf(null)).toBe(0);
    expect(glossOf(null, 60)).toBe(1);
    const fine = toonShadowBias(2, 4096).normalBias;
    const coarse = toonShadowBias(2, 1024).normalBias;
    expect(coarse).toBeGreaterThan(fine);
    expect(toonShadowBias(Number.NaN, 2048).normalBias).toBeGreaterThan(0);
  });

  it('match background follows the preset backdrop (Night dims and tints), off keeps the colours', () => {
    expect(matchedAmbient(false, '#e9edf6', '#cdbcab', { tint: '#1c2a4a', brightness: 0.12 })).toEqual({ sky: '#e9edf6', ground: '#cdbcab', strength: 1 });
    const night = matchedAmbient(true, '#e9edf6', '#cdbcab', { tint: '#1c2a4a', brightness: 0.12 });
    expect(night.strength).toBe(0.3);
    expect(night.sky).not.toBe('#e9edf6');
    expect(matchedAmbient(true, '#e9edf6', '#cdbcab', null).strength).toBe(1);
  });

  it('key angles invert the key direction (Camera relative to the shot, World fixed)', () => {
    const forward = [0.6, -0.2, -0.77] as const;
    for (const [az, el] of [[35, 40], [-120, 10], [170, 75], [0, 0]] as const) {
      const d = keyDirection('camera', az, el, forward, null);
      const back = keyAngles('camera', d, forward)!;
      expect(back.azimuthDeg).toBeCloseTo(az, 0);
      expect(back.elevationDeg).toBeCloseTo(el, 0);
      const w = keyAngles('world', keyDirection('world', az, el, null, null), null)!;
      expect(w.azimuthDeg).toBeCloseTo(az, 0);
    }
    expect(keyAngles('scene', [0, 1, 0], null)).toBeNull();
    // Camera mode: the same angles give the same direction relative to any camera.
    const a = keyDirection('camera', 35, 40, [0, 0, -1], null);
    const b = keyDirection('camera', 35, 40, [1, 0, 0], null);
    expect(a[1]).toBeCloseTo(b[1], 6);
    expect(a[0] * 0 + a[2] * -1).toBeCloseTo(b[0] * 1 + b[2] * 0, 6);
  });
});

describe('toon patch on three shaders (ANIME3)', () => {
  it('patches Standard, Lambert and Phong fragment shaders with every role define site', () => {
    for (const lib of [ShaderLib.physical, ShaderLib.lambert, ShaderLib.phong]) {
      const shader = { uniforms: {}, fragmentShader: lib.fragmentShader, vertexShader: lib.vertexShader } as never as Parameters<ReturnType<typeof toonPatchFor>>[0];
      toonPatchFor(createToonMaterialUniform())(shader);
      const fs = shader.fragmentShader;
      expect(fs).toContain('ssToonDirect( directLight');
      expect(fs).toContain('SS_TOON_EYE');
      expect(fs).toContain('SS_TOON_ROOM');
      expect(fs).not.toContain('#include <lights_fragment_end>');
      expect(Object.keys(shader.uniforms)).toContain('ssToonMat');
      // GLSL ES 3.0 reserved words must not be used as names (a compile error only a GPU would show).
      const reserved = /\b(?:float|vec[234]|int|bool)\s+(cast|input|output|sample|filter|common|partition|active|sizeof|namespace|using|template|class|union|enum|typedef|goto|inline|noinline|volatile|public|static|extern|external|interface|long|short|double|half|fixed|unsigned|superp|precise|resource|patch|subroutine)\b/;
      expect(fs.match(reserved)?.[1] ?? null).toBeNull();
    }
  });

  it('variants per role: defines, own ssToonMat, gloss synced from the source; shadow catcher tinted', () => {
    const source = new MeshStandardMaterial({ roughness: 0.2 });
    addShaderPatch(source, 'ss-mask', () => undefined);
    const prop = variantFor(source, 'toon', 'prop')!;
    const eye = variantFor(source, 'toon', 'eye')!;
    expect(prop).not.toBe(eye);
    expect((eye as MeshStandardMaterial).defines?.SS_TOON_EYE).toBe('');
    expect(variantFor(new MeshLambertMaterial(), 'toon', 'room')).not.toBeNull();
    expect(variantFor(new MeshPhongMaterial(), 'toon', 'glass')).not.toBeNull();
    expect(variantFor(source, 'toon', 'particle')).toBeNull();
    const scene = new Scene();
    const floor = new Mesh(new PlaneGeometry(), new ShadowMaterial({ opacity: 0.3 }));
    scene.add(floor);
    applyStyle(scene, 'anime', undefined);
    const catcher = floor.material as ShadowMaterial;
    expect(catcher).not.toBeInstanceOf(MeshStandardMaterial);
    expect(catcher.userData.ssStyleVariant).toBe(true);
    expect(catcher.color.r + catcher.color.g + catcher.color.b).toBeGreaterThan(0);
    expect(catcher.opacity).toBeCloseTo(0.3, 6);
    restoreStyle();
    expect((floor.material as ShadowMaterial).userData.ssStyleVariant).toBeUndefined();
  });
});

describe('anime settings commands (ANIME3)', () => {
  it('a slider drag is one undo step; different fields are separate steps', () => {
    let t = 0;
    const store = createDocStore(undefined, () => t);
    for (const v of [0.1, 0.2, 0.3]) {
      store.dispatch(setAnimeSettings, { patch: { shading: { edgeSoftness: v } }, coalesce: 'edge' });
      t += 10;
    }
    expect(resolveAnimeSettings(store.store.getState().doc.render.anime).shading.edgeSoftness).toBe(0.3);
    store.dispatch(setAnimeSettings, { patch: { light: { shadowSoftness: 0.9 } }, coalesce: 'shadow-softness' });
    store.undo();
    expect(resolveAnimeSettings(store.store.getState().doc.render.anime).light.shadowSoftness).toBe(0.3);
    expect(resolveAnimeSettings(store.store.getState().doc.render.anime).shading.edgeSoftness).toBe(0.3);
    store.undo();
    expect(store.store.getState().doc.render.anime).toBeUndefined();
  });

  it('new fields default when absent and parse when set', () => {
    const d = resolveAnimeSettings(undefined);
    expect(d.shading.skinBlush).toBe(false);
    expect(d.shading.highlights.angelRing).toBe(false);
    expect(d.shading.highlights.catchlight).toBe(true);
    expect(resolveAnimeSettings({ shading: { highlights: { angelRing: true } } }).shading.highlights.angelRing).toBe(true);
  });
});

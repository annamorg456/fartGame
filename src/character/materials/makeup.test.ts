import { Color, MeshStandardMaterial, ShaderLib, type WebGLProgramParametersWithUniforms } from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyMakeup, DEFAULT_MAKEUP, hasMakeup, hexToLinear, LIP_GLOSS, MAKEUP_STRENGTH, makeupParams, makeupUniformValues, type Rgb,
} from './makeup.ts';
import { skinFragment } from './skin.ts';
import { createSkinUniforms, patchSkinTint } from './tint.ts';

const on = (lips = 0, cheeks = 0, eyes = 0) => makeupParams({
  lips: { color: '#b0203a', amount: lips }, cheeks: { color: '#e07a86', amount: cheeks }, eyes: { color: '#7a5a9a', amount: eyes },
});

describe('makeup params (SPEC §49.5)', () => {
  it('absent is the default object, amounts 0', () => {
    expect(makeupParams(undefined)).toBe(DEFAULT_MAKEUP);
    expect(hasMakeup(DEFAULT_MAKEUP)).toBe(false);
  });

  it('clamps amounts, fills missing regions and rejects bad colours', () => {
    const m = makeupParams({ lips: { color: '#FF0000', amount: 2 }, cheeks: { color: 'red', amount: -1 }, eyes: { color: '#000000', amount: Number.NaN } });
    expect(m.lips).toEqual({ color: '#ff0000', amount: 1 });
    expect(m.cheeks).toEqual({ color: DEFAULT_MAKEUP.cheeks.color, amount: 0 });
    expect(m.eyes.amount).toBe(0);
    expect(makeupParams({ cheeks: { color: '#e07a86', amount: 0.4 } }).lips).toEqual(DEFAULT_MAKEUP.lips);
  });

  it('memoises per document value (no per-frame allocation)', () => {
    const raw = { lips: { color: '#b0203a', amount: 0.5 } };
    expect(makeupParams(raw)).toBe(makeupParams(raw));
  });
});

describe('makeup uniforms and tint (identity when off)', () => {
  it('converts hex like three (sRGB → linear)', () => {
    const c = new Color('#e07a86');
    const [r, g, b] = hexToLinear('#e07a86');
    expect(r).toBeCloseTo(c.r, 6);
    expect(g).toBeCloseTo(c.g, 6);
    expect(b).toBeCloseTo(c.b, 6);
  });

  it('is off while every amount is 0 and on with any amount', () => {
    expect(makeupUniformValues(on()).on).toBe(false);
    expect(makeupUniformValues(on(0, 0.01)).on).toBe(true);
  });

  it('normalises the blush to its brightest channel (a multiplier that never brightens)', () => {
    const { cheeks } = makeupUniformValues(on(0, 1));
    expect(Math.max(cheeks[0], cheeks[1], cheeks[2])).toBeCloseTo(1, 6);
    expect(cheeks[3]).toBe(1);
  });

  it('returns the colour itself when off, whatever the mask', () => {
    const color: Rgb = [0.5, 0.4, 0.3];
    expect(applyMakeup(color, [0.6, 0.6, 0.6], [1, 1, 1], makeupUniformValues(on()))).toBe(color);
  });

  it('leaves texels outside the mask unchanged and tints inside by the amount', () => {
    const color: Rgb = [0.5, 0.4, 0.3];
    const texel: Rgb = [0.6038, 0.6038, 0.6038];
    const u = makeupUniformValues(on(1, 1, 1));
    expect(applyMakeup(color, texel, [0, 0, 0], u)).toEqual(color);
    const lips = applyMakeup(color, texel, [1, 0, 0], u);
    const target = hexToLinear('#b0203a');
    for (let i = 0; i < 3; i++) expect(lips[i]).toBeCloseTo(color[i]! + (target[i]! - color[i]!) * MAKEUP_STRENGTH.lips, 5);
    const half = applyMakeup(color, texel, [1, 0, 0], makeupUniformValues(on(0.5)));
    expect(half[1]).toBeGreaterThan(lips[1]);
    const blush = applyMakeup(color, texel, [0, 1, 0], u);
    blush.forEach((v, i) => expect(v).toBeLessThanOrEqual(color[i]!));
    expect(blush[1] / blush[0]).toBeLessThan(color[1] / color[0]);
  });
});

function patchedFragment(): string {
  const material = new MeshStandardMaterial();
  patchSkinTint(material, createSkinUniforms());
  const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, undefined as never);
  return shader.fragmentShader;
}

describe('makeup shader step', () => {
  it('sits in the skin tint after the stubble and buzz cut, behind the uniform flag', () => {
    const fragment = patchedFragment();
    const buzz = fragment.indexOf('ssScalpColor, clamp( ssBuzz');
    const step = fragment.indexOf('if ( ssMakeupOn > 0.5 ) {');
    expect(buzz).toBeGreaterThan(0);
    expect(step).toBeGreaterThan(buzz);
    expect(fragment.indexOf('#endif', step)).toBeGreaterThan(step);
    expect(fragment).toContain('uniform sampler2D ssMakeupMap;');
  });

  it('starts with the flag off and no mask', () => {
    const u = createSkinUniforms();
    expect(u.ssMakeupOn.value).toBe(0);
    expect(u.ssMakeupMap.value).toBeNull();
  });

  it('gives the lipstick a little gloss only where the makeup step sets it', () => {
    const fragment = skinFragment(ShaderLib.physical.fragmentShader);
    expect(fragment).toContain('float ssLipGloss = 0.0;');
    expect(fragment).toContain(`if ( ssLipGloss > 0.0 ) roughnessFactor = max( roughnessFactor - ${LIP_GLOSS.toFixed(2)} * ssLipGloss`);
  });
});

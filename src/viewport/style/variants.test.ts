import { Mesh, MeshBasicMaterial, MeshStandardMaterial, PointLight, Scene, ShaderChunk, SphereGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { addShaderPatch, keyRole } from '../../character/materials/shaderPatch.ts';
import '../lighting/stableShadows.ts';
import { roleFromPatches } from './roles.ts';
import { applyStyle, restoreStyle, styleSwapState } from './swap.ts';
import { toonLightLoop } from './toonShader.ts';
import { keepsPatch, keptPatchKeys, variantFor, variantSource } from './variants.ts';

describe('patch roles and variant filtering (ANIME2)', () => {
  it('classifies the built-in keys', () => {
    expect(keyRole('ss-subdiv')).toBe('vertex');
    expect(keyRole('ss-mask')).toBe('cull');
    expect(keyRole('ss-pair-cull')).toBe('cull');
    expect(keyRole('ss-garment-z')).toBe('albedo');
    expect(keyRole('ss-fabric-hai')).toBe('normal');
    expect(keyRole('ss-skin')).toBe('lighting');
    expect(keyRole('ss-unknown')).toBe('lighting');
  });

  it('toon keeps vertex, cull and albedo (normal with surface detail); outline only vertex and cull', () => {
    const patches = [
      ['ss-soft', 'vertex'], ['ss-mask', 'cull'], ['ss-skin-tint', 'albedo'], ['ss-wrinkle', 'normal'], ['ss-skin', 'lighting'],
    ] as const;
    expect(keptPatchKeys(patches, 'toon', false)).toEqual(['ss-soft', 'ss-mask', 'ss-skin-tint']);
    expect(keptPatchKeys(patches, 'toon', true)).toEqual(['ss-soft', 'ss-mask', 'ss-skin-tint', 'ss-wrinkle']);
    expect(keptPatchKeys(patches, 'outline', true)).toEqual(['ss-soft', 'ss-mask']);
    expect(keepsPatch('mask', 'albedo', false)).toBe(false);
    expect(roleFromPatches(['ss-mask', 'ss-skin'])).toBe('skin');
    expect(roleFromPatches(['ss-card'])).toBe('brow');
  });

  it('the toon light loop keeps each shadow factor and replaces every RE_Direct', () => {
    const loop = toonLightLoop(ShaderChunk.lights_fragment_begin);
    expect(loop).not.toContain('RE_Direct( directLight');
    expect(loop.split('ssToonDirect(').length - 1).toBe(4);
    expect(loop).not.toContain('directLight.color *= ( directLight.visible && receiveShadow');
    expect(loop.split('ssToonShadow = ( directLight.visible').length - 1).toBe(4);
  });
});

describe('variant cache and swap (ANIME2)', () => {
  it('caches per source, rebuilds when the patch set changes, never touches the source', () => {
    const source = new MeshStandardMaterial({ color: '#ff0000' });
    addShaderPatch(source, 'ss-mask', () => undefined);
    const a = variantFor(source, 'toon', 'prop')!;
    expect(a).not.toBe(source);
    expect(variantFor(source, 'toon', 'prop')).toBe(a);
    expect(variantSource(a)).toBe(source);
    expect((a.userData as { ssPatches: Map<string, unknown> }).ssPatches.has('ss-toon')).toBe(true);
    expect((source.userData as { ssPatches: Map<string, unknown> }).ssPatches.has('ss-toon')).toBe(false);
    addShaderPatch(source, 'ss-skin-tint', () => undefined);
    const b = variantFor(source, 'toon', 'prop')!;
    expect(b).not.toBe(a);
    expect(variantFor(source, 'toon', 'skin')).not.toBe(b);
    expect(variantFor(new MeshBasicMaterial(), 'toon', 'prop')).toBeNull();
  });

  it('apply swaps styled meshes and scales practicals; restore is exact and idempotent', () => {
    const scene = new Scene();
    const source = new MeshStandardMaterial({ color: '#00ff00' });
    const mesh = new Mesh(new SphereGeometry(), source);
    const basic = new Mesh(new SphereGeometry(), new MeshBasicMaterial());
    const helper = new Mesh(new SphereGeometry(), new MeshStandardMaterial());
    helper.userData.ssStyleRole = 'helper';
    const lamp = new PointLight(0xffffff, 3);
    lamp.castShadow = true;
    scene.add(mesh, basic, helper, lamp);
    applyStyle(scene, 'standard', undefined);
    expect(mesh.material).toBe(source);
    applyStyle(scene, 'anime', undefined);
    expect(mesh.material).not.toBe(source);
    expect(basic.material).toBeInstanceOf(MeshBasicMaterial);
    expect((helper.material as MeshStandardMaterial).userData.ssStyleVariant).toBeUndefined();
    expect(lamp.intensity).toBeCloseTo(3 * 0.35, 6);
    expect(lamp.shadow.intensity).toBe(0);
    expect(styleSwapState.applied).toBe('anime');
    source.color.set('#0000ff');
    applyStyle(scene, 'anime', undefined);
    expect((mesh.material as MeshStandardMaterial).color.getHexString()).toBe('0000ff');
    restoreStyle();
    restoreStyle();
    expect(mesh.material).toBe(source);
    expect(lamp.intensity).toBe(3);
    expect(lamp.shadow.intensity).toBe(1);
    expect(styleSwapState.applied).toBe('standard');
  });
});

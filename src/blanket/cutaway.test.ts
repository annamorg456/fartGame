// §49.2 (follow-up #45): the blanket cutaway: the plane maths (cutaway.ts), the shader patch (BlanketMaterial.ts)
// and the cutaway-only change tests that keep the cloth bake.
import { type MeshDepthMaterial, type MeshPhysicalMaterial, ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { patchesOf, patchRoleOf } from '../character/materials/shaderPatch.ts';
import { blanketCutOf, createBlanketCutShadows, createBlanketMaterial, setBlanketCut } from './BlanketMaterial.ts';
import { cutawayKeysOnly, cutawayOf, cutawayOnly, cutawayPlane, isCutAway } from './cutaway.ts';
import { bedSupport, defaultBlanketParams } from './model.ts';

const bed = bedSupport('furniture.bed_double');

describe('cutaway plane', () => {
  it('is off at 0 (and for absent or invalid values)', () => {
    expect(cutawayPlane(bed, 0)).toBeNull();
    expect(cutawayPlane(bed, -1)).toBeNull();
    expect(cutawayPlane(bed, Number.NaN)).toBeNull();
    expect(cutawayOf({})).toBe(0);
    expect(cutawayOf({ cutaway: 2 })).toBe(1);
    expect(isCutAway(null, 5, 0, 0)).toBe(false);
  });

  it('moves from the right edge (−X, the default side) to the centre line', () => {
    const half = bed.width / 2;
    const p = cutawayPlane(bed, 0.5)!;
    expect(p).toEqual([-1, 0, 0, half * 0.5]);
    expect(isCutAway(p, -half * 0.6, 0.7, 0)).toBe(true);
    expect(isCutAway(p, -half * 0.4, 0.7, 0)).toBe(false);
    // The side drape (just past the mattress edge) goes first.
    expect(isCutAway(cutawayPlane(bed, 0.01, 'r'), -half - 0.02, 0.4, 0.3)).toBe(true);
    expect(isCutAway(cutawayPlane(bed, 0.01, 'r'), half + 0.02, 0.4, 0.3)).toBe(false);
    const full = cutawayPlane(bed, 1, 'r')!;
    expect(isCutAway(full, -0.001, 0, 0)).toBe(true);
    expect(isCutAway(full, 0.001, 0, 0)).toBe(false);
  });

  it('opens the left side and the foot the same way', () => {
    const left = cutawayPlane(bed, 1, 'l')!;
    expect(isCutAway(left, 0.3, 0.7, 0)).toBe(true);
    expect(isCutAway(left, -0.3, 0.7, 0)).toBe(false);
    const foot = cutawayPlane(bed, 0.5, 'foot')!;
    const footZ = bed.centerZ + bed.length / 2;
    expect(foot).toEqual([0, 0, 1, bed.centerZ + (bed.length / 2) * 0.5]);
    expect(isCutAway(foot, 0, 0.7, footZ - 0.2)).toBe(true);
    expect(isCutAway(foot, 0, 0.7, bed.centerZ + 0.2)).toBe(false);
  });
});

describe('cutaway shader patch', () => {
  const compile = (material: MeshPhysicalMaterial | MeshDepthMaterial, lib: { vertexShader: string; fragmentShader: string }) => {
    const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} as Record<string, unknown> };
    material.onBeforeCompile(shader as never, undefined as never);
    return shader;
  };

  it('discards past the plane only while the flag is on (a cull patch the style variants keep)', () => {
    const material = createBlanketMaterial();
    const patches = patchesOf(material);
    expect([...patches.keys()]).toEqual(['ss-blanket-puff', 'ss-blanket-quilt', 'ss-blanket-cut']);
    expect(patchRoleOf('ss-blanket-cut', patches.get('ss-blanket-cut')!)).toBe('cull');
    const shader = compile(material, ShaderLib.physical);
    expect(shader.vertexShader).toContain('vSsCutPos = position;');
    expect(shader.fragmentShader).toContain('if ( ssCutOn > 0.5 && dot( ssCutPlane.xyz, vSsCutPos ) > ssCutPlane.w ) discard;');
    // The quilt's puff still follows the begin_vertex chunk.
    expect(shader.vertexShader).toContain('transformed += objectNormal * ssQuiltPuff');
    const cut = blanketCutOf(material)!;
    expect(shader.uniforms.ssCutOn).toBe(cut.ssCutOn);
    expect(cut.ssCutOn.value).toBe(0);
    expect(setBlanketCut(cut, null)).toBe(false);
    expect(setBlanketCut(cut, [-1, 0, 0, 0.4])).toBe(true);
    expect(cut.ssCutOn.value).toBe(1);
    expect(cut.ssCutPlane.value.toArray()).toEqual([-1, 0, 0, 0.4]);
    expect(setBlanketCut(cut, null)).toBe(true);
    expect(cut.ssCutOn.value).toBe(0);
  });

  it('patches the shadow materials with the same uniforms', () => {
    const cut = blanketCutOf(createBlanketMaterial())!;
    const { depth, distance } = createBlanketCutShadows(cut);
    expect(compile(depth, ShaderLib.depth).fragmentShader).toContain('discard;');
    const d = compile(distance as unknown as MeshDepthMaterial, ShaderLib.distance);
    expect(d.uniforms.ssCutPlane).toBe(cut.ssCutPlane);
  });
});

describe('cutaway-only changes (the cloth bake is kept)', () => {
  it('compares blankets without their cutaway fields', () => {
    const a = defaultBlanketParams();
    expect(cutawayOnly(a, { ...a, cutaway: 0.6, cutawaySide: 'foot' })).toBe(true);
    expect(cutawayOnly(a, { ...a, cover: 0.5 })).toBe(false);
    expect(cutawayOnly(a, { ...a, bakeFrom: 249 })).toBe(false);
  });

  it('compares tracks without their blanket.cutaway keys', () => {
    const cover = [{ t: 0, value: 0.95, easing: 'linear' as const }];
    const base = { params: { 'blanket.cover': cover } };
    expect(cutawayKeysOnly(base, { params: { 'blanket.cover': cover, 'blanket.cutaway': [{ t: 1, value: 0.7, easing: 'linear' }] } })).toBe(true);
    expect(cutawayKeysOnly(undefined, { params: { 'blanket.cutaway': [] } })).toBe(true);
    expect(cutawayKeysOnly(base, { params: { 'blanket.cover': [...cover] } })).toBe(false);
    expect(cutawayKeysOnly(base, { ...base, events: [] })).toBe(false);
  });
});

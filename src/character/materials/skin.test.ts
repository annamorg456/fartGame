import { ShaderChunk, ShaderLib } from 'three';
import { describe, expect, it } from 'vitest';
import { skinFragment, skinLightLoopChunk, skinLightsChunk, skinNormalChunk } from './skin.ts';

describe('skin lighting (SPEC §34.7, §39.1)', () => {
  const chunk = skinLightsChunk();

  it('wraps the diffuse term only', () => {
    expect(chunk).toContain('reflectedLight.directDiffuse += ssDiffuseIrradiance * directLight.color * BRDF_Lambert');
    expect(chunk).not.toContain('reflectedLight.directDiffuse += irradiance * BRDF_Lambert');
  });

  it('keeps the true N·L on specular and the fuzz, so grazing silhouettes cannot blow up', () => {
    expect(chunk).toContain('vec3 irradiance = dotNL * directLight.color;');
    expect(chunk).toContain('reflectedLight.directSpecular += irradiance * specularBRDF');
    expect(chunk).toMatch(/reflectedLight\.directSpecular \+= irradiance \* \( 0\.06/);
    expect(chunk).not.toMatch(/vec3 irradiance = ssWrapNL/);
    expect(chunk).not.toMatch(/directSpecular \+= ssDiffuseIrradiance/);
  });

  it('mixes two specular lobes by Finish', () => {
    expect(chunk).toContain('specularBRDF = mix( ssBroad, ssSharp, 0.12 + 0.38 * ssFinish );');
  });

  it('copies every unshadowed light color for the transmission', () => {
    const loop = skinLightLoopChunk();
    expect(loop.match(/ssLightRaw = directLight\.color;/g)).toHaveLength(4);
    expect(ShaderChunk.lights_fragment_begin).not.toContain('ssLightRaw');
  });

  it('fades the detail normal and keeps the smooth normal', () => {
    const normal = skinNormalChunk();
    expect(normal.startsWith('ssSmoothN = normal;')).toBe(true);
    expect(normal).toContain('mapN.xy *= normalScale * ssDetailFade( vNormalMapUv )');
  });

  it('patches the physical fragment shader, leaving the anchors later patches use', () => {
    const fragment = skinFragment(ShaderLib.physical.fragmentShader);
    expect(fragment).toContain('#include <map_fragment>');
    expect(fragment).toContain('if ( ssMaskOut > 0.5 ) gl_FragColor.a = ssMaskAlpha;');
    expect(fragment).toContain('#include <lights_fragment_end>');
    expect(fragment).not.toContain('#include <lights_physical_pars_fragment>');
  });
});

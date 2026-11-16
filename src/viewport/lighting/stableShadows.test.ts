import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { patchLightLoop, patchShadowChunk } from './stableShadows.ts';

describe('stable soft shadows', () => {
  it('is installed on import: no per-pixel noise left in the PCF filters', () => {
    const chunk = ShaderChunk.shadowmap_pars_fragment;
    expect(chunk).toContain('Scene Studio: stable soft shadows');
    expect(chunk).not.toContain('interleavedGradientNoise( gl_FragCoord.xy )');
    expect(chunk.match(/for \( int i = 0; i < 32; i \+\+ \)/g)).toHaveLength(2);
  });

  it('patches three’s original chunk and leaves a patched one alone', () => {
    const original = [
      'float getShadow() {',
      '\tfloat phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;',
      '\tshadow = ( texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 0, 5, phi ) * radius, shadowCoord.z ) ) ) * 0.2;',
      '}',
      'float getPointShadow() {',
      '\tfloat phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;',
      '\tvec2 sample0 = vogelDiskSample( 0, 5, phi );',
      '\tshadow = ( texture( shadowMap, vec4( bd3D + ( tangent * sample0.x ) * texelSize, dp ) ) ) * 0.2;',
      '}',
    ].join('\n');
    const patched = patchShadowChunk(original);
    expect(patched).not.toBeNull();
    expect(patched).toContain('vec3( shadowCoord.xy + vogelDiskSample( i, taps, 0.0 ) * radius');
    expect(patched).toContain('vec4( bd3D + ( tangent * s.x + bitangent * s.y ) * texelSize, dp )');
    expect(patchShadowChunk(patched ?? '')).toBe(patched);
  });

  it('refuses code it does not recognize', () => {
    expect(patchShadowChunk('float getShadow() { return 1.0; }')).toBeNull();
    expect(patchLightLoop('void main() {}')).toBeNull();
  });

  it('PERF2: the light loop skips shadow lookups at shadow intensity 0, once', () => {
    const chunk = ShaderChunk.lights_fragment_begin;
    expect(chunk).toContain('receiveShadow && pointLightShadow.shadowIntensity > 0.0 )');
    expect(chunk).toContain('receiveShadow && spotLightShadow.shadowIntensity > 0.0 )');
    expect(chunk).toContain('receiveShadow && directionalLightShadow.shadowIntensity > 0.0 )');
    expect(chunk).toContain('receiveShadow && sunLightShadow.shadowIntensity > 0.0 )');
    expect(patchLightLoop(chunk)).toBe(chunk);
  });
});

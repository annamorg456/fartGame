// The garment look shader patch (SPEC §6.5, SWIM1 §40.3): main/secondary colors through a pattern mask (tiled by a
// 2×3 UV matrix: real-world size and rotation, garmentPrints.ts), an imported image (tiled, or one placed print with
// an analytic anti-aliased edge; opaque: only its RGB is used), and the swim look zones: trim = hem bands
// (`_hemw > 0.0005 && _hemd < _hemw`, CLOTH1 attributes), ties = `_zone` 2, hardware = `_zone` 3 (finish metalness
// and roughness, no sheen). Garments without `_zone` are all fabric. SPEC §34.7: no per-pixel noise, bounded values.
import { Color, type Material, type Texture, Vector3 } from 'three';
import type { UvMatrix } from './garmentPrints.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

export interface GarmentUniforms {
  ssMain: { value: Color };
  ssSecondary: { value: Color };
  ssPatternMap: { value: Texture | null };
  ssPatternOn: { value: number };
  ssPatRow0: { value: Vector3 };
  ssPatRow1: { value: Vector3 };
  ssImageMap: { value: Texture | null };
  /** 0 = none, 1 = tiled, 2 = placed print. */
  ssImageMode: { value: number };
  ssImgRow0: { value: Vector3 };
  ssImgRow1: { value: Vector3 };
  ssTrim: { value: Color };
  ssTrimOn: { value: number };
  ssTies: { value: Color };
  ssTiesOn: { value: number };
  ssHardware: { value: Color };
  ssHwMetal: { value: number };
  ssHwRough: { value: number };
}

export function garmentUniforms(main: string, secondary: string): GarmentUniforms {
  return {
    ssMain: { value: new Color(main) }, ssSecondary: { value: new Color(secondary) },
    ssPatternMap: { value: null }, ssPatternOn: { value: 0 }, ssPatRow0: { value: new Vector3(1, 0, 0) }, ssPatRow1: { value: new Vector3(0, 1, 0) },
    ssImageMap: { value: null }, ssImageMode: { value: 0 }, ssImgRow0: { value: new Vector3(1, 0, 0) }, ssImgRow1: { value: new Vector3(0, 1, 0) },
    ssTrim: { value: new Color(main) }, ssTrimOn: { value: 0 }, ssTies: { value: new Color(main) }, ssTiesOn: { value: 0 },
    ssHardware: { value: new Color('#d8ae5a') }, ssHwMetal: { value: 1 }, ssHwRough: { value: 0.3 },
  };
}

/** Writes a UV matrix into two row uniforms. */
export function setUvRows(row0: { value: Vector3 }, row1: { value: Vector3 }, m: UvMatrix): void {
  row0.value.set(m[0], m[1], m[2]);
  row1.value.set(m[3], m[4], m[5]);
}

const FRAGMENT_HEAD = `uniform vec3 ssMain;
uniform vec3 ssSecondary;
uniform sampler2D ssPatternMap;
uniform float ssPatternOn;
uniform vec3 ssPatRow0;
uniform vec3 ssPatRow1;
uniform sampler2D ssImageMap;
uniform float ssImageMode;
uniform vec3 ssImgRow0;
uniform vec3 ssImgRow1;
uniform vec3 ssTrim;
uniform float ssTrimOn;
uniform vec3 ssTies;
uniform float ssTiesOn;
uniform vec3 ssHardware;
uniform float ssHwMetal;
uniform float ssHwRough;
varying vec2 vSsUv;
#ifdef SS_ZONE
varying float vSsZone;
#endif
`;

const LOOK = `
	float ssZone = 0.0;
#ifdef SS_ZONE
	ssZone = floor( vSsZone + 0.5 );
#endif
#ifdef SS_HEM
	if ( ssZone < 0.5 && vSsHem.z > 0.0005 && vSsHem.x < vSsHem.z ) ssZone = 1.0;
#endif
	vec3 ssUv3 = vec3( vSsUv, 1.0 );
	float ssMask = ssPatternOn > 0.5 ? texture2D( ssPatternMap, vec2( dot( ssPatRow0, ssUv3 ), dot( ssPatRow1, ssUv3 ) ) ).r : 0.0;
	vec3 ssBase = mix( ssMain, ssSecondary, ssMask );
	if ( ssImageMode > 0.5 ) {
		vec2 iuv = vec2( dot( ssImgRow0, ssUv3 ), dot( ssImgRow1, ssUv3 ) );
		vec3 img = texture2D( ssImageMap, iuv ).rgb;
		float inside = 1.0;
		if ( ssImageMode > 1.5 ) {
			vec2 e = max( fwidth( iuv ), vec2( 1e-5 ) );
			vec2 lo = smoothstep( - e, e, iuv );
			vec2 hi = vec2( 1.0 ) - smoothstep( vec2( 1.0 ) - e, vec2( 1.0 ) + e, iuv );
			inside = lo.x * lo.y * hi.x * hi.y;
		}
		ssBase = mix( ssBase, img, inside );
	}
	vec3 ssColor = ssBase;
	if ( ssZone > 2.5 ) ssColor = ssHardware;
	else if ( ssZone > 1.5 ) ssColor = mix( ssBase, ssTies, ssTiesOn );
	else if ( ssZone > 0.5 ) ssColor = mix( ssBase, ssTrim, ssTrimOn );
	diffuseColor.rgb *= ssColor;`;

/** Patches the look into a garment material; `zone` = the geometry carries the `_zone` attribute. */
export function patchGarmentLook(material: Material, uniforms: GarmentUniforms, zone: boolean): void {
  addShaderPatch(material, zone ? 'ss-garment-z' : 'ss-garment', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const define = zone ? '#define SS_ZONE\n' : '';
    shader.vertexShader = `${define}varying vec2 vSsUv;\n${zone ? 'attribute float _zone;\nvarying float vSsZone;\n' : ''}${replaceOnce(
      shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>\n\tvSsUv = uv;${zone ? '\n\tvSsZone = _zone;' : ''}`, 'garment uv')}`;
    let fs = replaceOnce(shader.fragmentShader, '#include <map_fragment>', `#include <map_fragment>${LOOK}`, 'garment look');
    fs = replaceOnce(fs, '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
	if ( ssZone > 2.5 ) {
		metalnessFactor = ssHwMetal;
		roughnessFactor = ssHwRough;
	}`, 'garment hardware');
    fs = replaceOnce(fs, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_SHEEN
	if ( ssZone > 2.5 ) material.sheenColor = vec3( 0.0 );
#endif`, 'garment hardware sheen');
    shader.fragmentShader = define + FRAGMENT_HEAD + fs;
  }, { color: () => uniforms.ssMain.value });
}

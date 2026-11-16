// Runtime tints for the neutral character textures made by the pipeline (SPEC §5.5, §5.6):
// - skin: tone color over a neutral albedo, the aged detail albedo blended in by the age slider, and two overlays
//   driven by body attributes: stubble (`_beard`) and the buzz cut (`_scalp`); SKIN1: inside the head UV island the
//   close-up face texture (twice the texel density, feathered at the island's rectangle) replaces the base map when on;
//   follow-up #45 (§49.5): makeup (lips, blush, upper lids) through the makeup mask, last (makeup.ts MAKEUP_GLSL; a
//   uniform flag keeps it an exact identity while every amount is 0);
// - eyes: the iris disc of the grey eye texture tinted to the chosen color;
// - cards (hair, beards, brows): grayscale texture × tint, with darker roots (`_hairdist`, metres from the skin).
// Each patch keeps its uniforms in a small object owned by the character, so changing a color is a uniform write.
import { Color, type MeshStandardMaterial, type Texture, Vector4 } from 'three';
import { MAKEUP_GLSL } from './makeup.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

/** Mean of the neutral skin texture (asset-pipeline/blender/lib/sstex.py SKIN_MEAN, sRGB). */
export const SKIN_TEXTURE_MEAN = 0.8;
/** Linear value of the neutral card texture mean (sstex.py CARD_MEAN = 0.5 sRGB). */
export const CARD_TEXTURE_MEAN_LINEAR = 0.214;
/** Iris discs in the MakeHuman eye texture (glTF UVs, origin top-left) and their radius. */
export const IRIS_CENTERS = ['vec2( 0.705, 0.295 )', 'vec2( 0.291, 0.701 )'];
export const IRIS_RADIUS = 0.112;

const uniform = <T>(value: T): { value: T } => ({ value });

export interface SkinUniforms {
  ssAgedMap: { value: Texture | null };
  ssAge: { value: number };
  ssStubble: { value: number };
  ssStubbleColor: { value: Color };
  ssScalp: { value: number };
  ssScalpColor: { value: Color };
  ssFaceMap: { value: Texture | null };
  ssFaceOn: { value: number };
  /** Head UV island (u0, v0, u1, v1), glTF UV axes. */
  ssFaceRect: { value: Vector4 };
  /** Follow-up #45 (§49.5): the makeup mask (R lips, G cheeks, B upper lids) over its rect; 0 = off (exact identity). */
  ssMakeupMap: { value: Texture | null };
  ssMakeupOn: { value: number };
  ssMakeupRect: { value: Vector4 };
  /** Linear rgb + amount per region (makeup.ts makeupUniformValues; the cheeks' rgb is a blush multiplier). */
  ssLips: { value: Vector4 };
  ssCheeks: { value: Vector4 };
  ssLids: { value: Vector4 };
}

export function createSkinUniforms(): SkinUniforms {
  return {
    ssAgedMap: uniform<Texture | null>(null), ssAge: uniform(0), ssStubble: uniform(0), ssStubbleColor: uniform(new Color(0.05, 0.035, 0.03)),
    ssScalp: uniform(0), ssScalpColor: uniform(new Color(0.05, 0.035, 0.03)),
    ssFaceMap: uniform<Texture | null>(null), ssFaceOn: uniform(0), ssFaceRect: uniform(new Vector4(0, 0, 1, 1)),
    ssMakeupMap: uniform<Texture | null>(null), ssMakeupOn: uniform(0), ssMakeupRect: uniform(new Vector4(0, 0, 1, 1)),
    ssLips: uniform(new Vector4()), ssCheeks: uniform(new Vector4(1, 1, 1, 0)), ssLids: uniform(new Vector4()),
  };
}

// Per-texel hash: small dark dots for stubble and buzz cut.
const HASH = 'fract( sin( dot( floor( vMapUv * 2048.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 )';

export function patchSkinTint(material: MeshStandardMaterial, uniforms: SkinUniforms): void {
  addShaderPatch(material, 'ss-skin-tint', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `attribute float _beard;\nattribute float _scalp;\nvarying float vSsBeard;\nvarying float vSsScalp;\n${replaceOnce(
      shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n\tvSsBeard = _beard;\n\tvSsScalp = _scalp;', 'skin tint vertex')}`;
    shader.fragmentShader = `uniform sampler2D ssAgedMap;
uniform float ssAge;
uniform float ssStubble;
uniform vec3 ssStubbleColor;
uniform float ssScalp;
uniform vec3 ssScalpColor;
uniform sampler2D ssFaceMap;
uniform float ssFaceOn;
uniform vec4 ssFaceRect;
uniform sampler2D ssMakeupMap;
uniform float ssMakeupOn;
uniform vec4 ssMakeupRect;
uniform vec4 ssLips;
uniform vec4 ssCheeks;
uniform vec4 ssLids;
varying float vSsBeard;
varying float vSsScalp;
${replaceOnce(shader.fragmentShader, '#include <map_fragment>', `#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	if ( ssFaceOn > 0.5 ) {
		vec2 ssFaceUv = ( vMapUv - ssFaceRect.xy ) / ( ssFaceRect.zw - ssFaceRect.xy );
		vec2 ssEdge = min( ssFaceUv, 1.0 - ssFaceUv );
		float ssFaceW = smoothstep( 0.0, 0.02, min( ssEdge.x, ssEdge.y ) );
		vec4 ssFace = texture2D( ssFaceMap, clamp( ssFaceUv, 0.0, 1.0 ) );
		sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, ssFace.rgb, ssFaceW );
	}
	if ( ssAge > 0.0 ) sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, texture2D( ssAgedMap, vMapUv ).rgb, ssAge );
	diffuseColor *= sampledDiffuseColor;
	float ssDots = ${HASH};
	float ssStub = ssStubble * vSsBeard * ( 0.32 + 0.45 * step( 0.55, ssDots ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, ssStubbleColor, clamp( ssStub, 0.0, 1.0 ) );
	float ssBuzz = ssScalp * vSsScalp * ( 0.62 + 0.3 * step( 0.45, ssDots ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, ssScalpColor, clamp( ssBuzz, 0.0, 1.0 ) );${MAKEUP_GLSL}
#endif`, 'skin tint fragment')}`;
  });
}

export interface IrisUniforms {
  ssIrisColor: { value: Color };
}

export function createIrisUniforms(): IrisUniforms {
  return { ssIrisColor: uniform(new Color(0.12, 0.06, 0.03)) };
}

export function patchIris(material: MeshStandardMaterial, uniforms: IrisUniforms): void {
  addShaderPatch(material, 'ss-iris', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = `uniform vec3 ssIrisColor;\n${replaceOnce(shader.fragmentShader, '#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
	float ssIrisD = min( distance( vMapUv, ${IRIS_CENTERS[0]} ), distance( vMapUv, ${IRIS_CENTERS[1]} ) );
	float ssIris = 1.0 - smoothstep( ${(IRIS_RADIUS - 0.008).toFixed(3)}, ${IRIS_RADIUS.toFixed(3)}, ssIrisD );
	float ssIrisLum = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, ssIrisColor * clamp( ssIrisLum / 0.16, 0.0, 2.0 ), ssIris );
#endif`, 'iris tint')}`;
  });
}

export interface CardUniforms {
  ssTint: { value: Color };
  ssRoot: { value: number };
}

export function createCardUniforms(): CardUniforms {
  return { ssTint: uniform(new Color(0.05, 0.035, 0.03)), ssRoot: uniform(0) };
}

/** Hair, beard and brow cards: tint over the neutral texture; `roots` adds the root darkening (hair, beards). */
export function patchCardTint(material: MeshStandardMaterial, uniforms: CardUniforms, roots: boolean): void {
  material.color.setRGB(1, 1, 1);
  addShaderPatch(material, roots ? 'ss-card-roots' : 'ss-card', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (roots) {
      shader.vertexShader = `attribute float _hairdist;\nvarying float vSsHairDist;\n${replaceOnce(
        shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\n\tvSsHairDist = _hairdist;', 'hair roots vertex')}`;
    }
    shader.fragmentShader = `uniform vec3 ssTint;\nuniform float ssRoot;\n${roots ? 'varying float vSsHairDist;\n' : ''}${replaceOnce(
      shader.fragmentShader, '#include <map_fragment>', `#include <map_fragment>
	diffuseColor.rgb = ssTint * ( diffuseColor.r / ${CARD_TEXTURE_MEAN_LINEAR} );
	${roots ? 'diffuseColor.rgb *= 1.0 - ssRoot * 0.6 * ( 1.0 - smoothstep( 0.004, 0.035, vSsHairDist ) );' : ''}`, 'card tint')}`;
  }, { color: () => plainTint.copy(uniforms.ssTint.value).multiplyScalar(1 / CARD_TEXTURE_MEAN_LINEAR) });
}

const plainTint = new Color();

/** sRGB hex → linear color (the tints are multiplied in linear space). */
export function linearColor(hex: string, target = new Color()): Color {
  return target.set(hex); // three.js converts hex input from sRGB to the linear working space
}

// GPU side of HAIR1's hair motion (SPEC §42): after skinning, every hair vertex is re-skinned in world space to the two
// guide chains around it (attribute `ssHairChain` = chain A, chain B, weight of B, strand distance), by its strand
// distance along the chain: each chain bone carries a rotation (rigid → solved segment) and a translation, blended
// between neighbouring bones, faded in from the root so the scalp never moves. Short styles add a tip wobble from
// `_hairdist` (metres from the skin), and wet/frizz move the volume toward or away from the skull. The same patch runs
// on the hair's depth and distance materials, so shadows move with the hair. Data: one small float texture per
// character (row = chain: 4 bone quaternions, 4 translations, then span and on), plus three vec4 uniforms.
import {
  DataTexture, FloatType, type Material, MeshDepthMaterial, MeshDistanceMaterial, NearestFilter, RGBADepthPacking, RGBAFormat,
  Vector4,
} from 'three';
import { CHAIN_BONES, HAIR_CHAIN_ATTRIBUTE, MAX_CHAINS } from '../hair/chains.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

/** Texels per chain row: 4 quaternions, 4 translations, span/on. */
export const HAIR_TEX_WIDTH = 16;
export const HAIR_INFO_TEXEL = CHAIN_BONES * 2;

export interface HairMotionUniforms {
  ssHairData: { value: DataTexture };
  /** xyz: wobble offset (world), w: on. */
  ssHairWobble: { value: Vector4 };
  /** x, y: wobble ramp over `_hairdist` (m); z: chains on. */
  ssHairRamp: { value: Vector4 };
  /** xyz: skull centre (world); w: puff (−1 flat … +1 frizz). */
  ssHairPuff: { value: Vector4 };
}

export function createHairUniforms(): HairMotionUniforms {
  const data = new Float32Array(HAIR_TEX_WIDTH * MAX_CHAINS * 4);
  const texture = new DataTexture(data, HAIR_TEX_WIDTH, MAX_CHAINS, RGBAFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return {
    ssHairData: { value: texture }, ssHairWobble: { value: new Vector4() }, ssHairRamp: { value: new Vector4(0.01, 0.05, 0, 0) },
    ssHairPuff: { value: new Vector4() },
  };
}

const B = CHAIN_BONES;

const HAIR_MOTION_PARS = (declareDist: boolean): string => /* glsl */ `
#ifdef USE_SKINNING
uniform highp sampler2D ssHairData;
uniform vec4 ssHairWobble;
uniform vec4 ssHairRamp;
uniform vec4 ssHairPuff;
attribute vec4 ${HAIR_CHAIN_ATTRIBUTE};
${declareDist ? 'attribute float _hairdist;' : ''}
vec3 ssHairRot( vec4 q, vec3 v ) {
	vec3 t = 2.0 * cross( q.xyz, v );
	return v + q.w * t + cross( q.xyz, t );
}
void ssHairChainAdd( float chainF, float w, vec3 p, vec3 n, inout vec3 accP, inout vec3 accN ) {
	if ( w <= 0.0 ) return;
	int c = int( chainF + 0.5 );
	vec4 info = chainF < -0.5 ? vec4( 0.0 ) : texelFetch( ssHairData, ivec2( ${HAIR_INFO_TEXEL}, c ), 0 );
	if ( info.y < 0.5 ) {
		accP += w * p;
		accN += w * n;
		return;
	}
	float u = clamp( ${HAIR_CHAIN_ATTRIBUTE}.w / max( info.x, 1e-4 ), 0.0, 1.0 ) * ${B}.0;
	float s = u - 0.5;
	int k0 = int( clamp( floor( s ), 0.0, ${B - 1}.0 ) );
	int k1 = min( k0 + 1, ${B - 1} );
	float f = clamp( s - float( k0 ), 0.0, 1.0 );
	vec4 q0 = texelFetch( ssHairData, ivec2( k0, c ), 0 );
	vec4 q1 = texelFetch( ssHairData, ivec2( k1, c ), 0 );
	vec3 t0 = texelFetch( ssHairData, ivec2( k0 + ${B}, c ), 0 ).xyz;
	vec3 t1 = texelFetch( ssHairData, ivec2( k1 + ${B}, c ), 0 ).xyz;
	// The cap on the skull never moves: the motion fades in over the first centimetres of the strand.
	float root = smoothstep( 0.02, min( 0.09, 0.6 * info.x ), ${HAIR_CHAIN_ATTRIBUTE}.w );
	accP += w * mix( p, mix( ssHairRot( q0, p ) + t0, ssHairRot( q1, p ) + t1, f ), root );
	accN += w * mix( n, mix( ssHairRot( q0, n ), ssHairRot( q1, n ), f ), root );
}
void ssHairChains( inout vec3 wp, inout vec3 wn ) {
	if ( ssHairRamp.z < 0.5 ) return;
	vec3 accP = vec3( 0.0 );
	vec3 accN = vec3( 0.0 );
	ssHairChainAdd( ${HAIR_CHAIN_ATTRIBUTE}.x, 1.0 - ${HAIR_CHAIN_ATTRIBUTE}.z, wp, wn, accP, accN );
	ssHairChainAdd( ${HAIR_CHAIN_ATTRIBUTE}.y, ${HAIR_CHAIN_ATTRIBUTE}.z, wp, wn, accP, accN );
	wp = accP;
	wn = accN;
}
void ssHairMotion( inout vec3 pos ) {
	mat3 m3 = mat3( modelMatrix );
	float s2 = max( dot( m3[ 0 ], m3[ 0 ] ), 1e-8 );
	vec3 wp = ( modelMatrix * vec4( pos, 1.0 ) ).xyz;
	vec3 wn = vec3( 0.0, 1.0, 0.0 );
	ssHairChains( wp, wn );
	float h = _hairdist;
	if ( ssHairWobble.w > 0.5 ) wp += ssHairWobble.xyz * smoothstep( ssHairRamp.x, ssHairRamp.y, h );
	if ( abs( ssHairPuff.w ) > 1e-3 ) {
		vec3 dir = wp - ssHairPuff.xyz;
		float l = length( dir );
		float jitter = ssHairPuff.w > 0.0 ? 0.6 + 0.8 * fract( sin( dot( position.xyz, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ) : 1.0;
		if ( l > 1e-4 ) wp += dir / l * clamp( h, 0.0, 0.08 ) * ssHairPuff.w * 0.8 * jitter;
	}
	pos = ( transpose( m3 ) * ( wp - modelMatrix[ 3 ].xyz ) ) / s2;
}
void ssHairMotionNormal( inout vec3 nrm ) {
	if ( ssHairRamp.z < 0.5 ) return;
	mat3 m3 = mat3( modelMatrix );
	vec3 wp = vec3( 0.0 );
	vec3 wn = m3 * nrm;
	ssHairChains( wp, wn );
	nrm = transpose( m3 ) * wn;
}
#endif
`;

/** Adds the hair motion to a skinned hair material or its depth/distance material (idempotent). */
export function patchHairMotion(material: Material, uniforms: HairMotionUniforms): void {
  const data = material.userData as { ssPatches?: Map<string, unknown> };
  if (data.ssPatches instanceof Map && data.ssPatches.has('ss-hair-motion')) return;
  addShaderPatch(material, 'ss-hair-motion', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const declare = !shader.vertexShader.includes('attribute float _hairdist;');
    let vs = replaceOnce(shader.vertexShader, '#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${HAIR_MOTION_PARS(declare)}`, 'hair motion pars');
    vs = replaceOnce(vs, '#include <skinning_vertex>', '#include <skinning_vertex>\n#ifdef USE_SKINNING\n\tssHairMotion( transformed );\n#endif', 'hair motion');
    vs = replaceOnce(vs, '#include <skinnormal_vertex>', '#include <skinnormal_vertex>\n#ifdef USE_SKINNING\n\tssHairMotionNormal( objectNormal );\n#endif', 'hair motion normal');
    shader.vertexShader = vs;
  });
}

/**
 * Depth and distance materials for a hair mesh (three copies the hair's map and alpha test onto custom shadow
 * materials each frame), patched with the motion and with `extra` (CLIP2's hair push).
 */
export function hairShadowMaterials(uniforms: HairMotionUniforms, extra: (m: Material) => void): { depth: MeshDepthMaterial; distance: MeshDistanceMaterial } {
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  const distance = new MeshDistanceMaterial();
  for (const m of [depth, distance]) {
    extra(m);
    patchHairMotion(m, uniforms);
  }
  return { depth, distance };
}

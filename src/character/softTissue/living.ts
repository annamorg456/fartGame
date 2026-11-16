// GPU side of FLESH2 (SPEC §39.4), inserted into every skinned material FLESH1 patches (body, garments, underlayer,
// their depth/distance materials) and SMOOTH1's deform pass, so all of them deform alike:
// - before skinning (rest space, after the morphs and the pose correctives): the muscle-flex and breathing regions push
//   their vertices along the rest normal by the frame's amount (attribute `ssLiving` = wA, iA, wB, iB);
// - skinning: dual-quaternion skinning blended with three's linear skinning by the per-vertex weight `ssDqs`, for the
//   position and the normal.
// The per-frame amounts ride in the FLESH1 bone-texture tail (deform.ts): texels LIVING_BASE… hold one float per
// region; the header's z is 1 when FLESH2 is on. Without the header (thumbnails, QA pages before the first frame) DQS
// still applies and nothing else moves.
import { DQS_PARS } from './dqs.ts';
import { LIVING_COUNT } from './livingRegions.ts';

export const LIVING_ATTRIBUTE = 'ssLiving';
export const DQS_ATTRIBUTE = 'ssDqs';
/** First tail texel of the region amounts (after FLESH1's header, regions and contacts) and how many. */
export const LIVING_BASE = 36;
export const LIVING_TEXELS = Math.ceil(LIVING_COUNT / 4);

/** Declarations; after SOFT_TISSUE_PARS (uses ssSoftTexel and the magic header). */
export function livingPars(magic: number): string {
  return /* glsl */ `
#ifdef USE_SKINNING
attribute vec4 ${LIVING_ATTRIBUTE};
attribute float ${DQS_ATTRIBUTE};
float ssLivingState() {
	vec4 head = ssSoftTexel( 0 );
	if ( abs( head.x - ${magic}.0 ) > 0.5 ) return - 1.0;
	return head.z;
}
float ssLivingAt( int r ) {
	vec4 t = ssSoftTexel( ${LIVING_BASE} + r / 4 );
	int c = r - ( r / 4 ) * 4;
	return c == 0 ? t.x : ( c == 1 ? t.y : ( c == 2 ? t.z : t.w ) );
}
${DQS_PARS}
#endif
`;
}

/** After `<skinbase_vertex>`: the blended dual quaternion of the vertex (only where its DQS weight is non-zero). */
export const LIVING_SKINBASE = /* glsl */ `
#ifdef USE_SKINNING
	float ssLs = ssLivingState();
	float ssDqW = ssLs != 0.0 ? ${DQS_ATTRIBUTE} : 0.0;
	vec4 ssDqR = vec4( 0.0, 0.0, 0.0, 1.0 );
	vec4 ssDqD = vec4( 0.0 );
	float ssDqS = 1.0;
	if ( ssDqW > 0.001 ) ssDqBlend( boneMatX, boneMatY, boneMatZ, boneMatW, skinWeight, ssDqR, ssDqD, ssDqS );
#endif
`;

/** Replaces `<skinnormal_vertex>`: three's skinned normal, mixed with the DQS-rotated one. */
export const LIVING_SKINNORMAL = /* glsl */ `
#ifdef USE_SKINNING
	vec3 ssPreN = objectNormal;
#endif
#include <skinnormal_vertex>
#ifdef USE_SKINNING
	if ( ssDqW > 0.001 ) {
		vec3 ssDn = ( bindMatrixInverse * vec4( ssDqRotate( ssDqR, ( bindMatrix * vec4( ssPreN, 0.0 ) ).xyz ), 0.0 ) ).xyz;
		objectNormal = mix( objectNormal, ssDn, ssDqW );
	}
#endif
`;

/** After `<morphtarget_vertex>`: flex and breathing bulges in rest space. */
export const LIVING_OFFSET = /* glsl */ `
#ifdef USE_SKINNING
	if ( ssLs > 0.5 ) {
		vec4 ssLw = ${LIVING_ATTRIBUTE};
		float ssLd = 0.0;
		if ( ssLw.x > 0.0 ) ssLd += ssLw.x * ssLivingAt( int( ssLw.y + 0.5 ) );
		if ( ssLw.z > 0.0 ) ssLd += ssLw.z * ssLivingAt( int( ssLw.w + 0.5 ) );
		transformed += normal * ssLd;
	}
#endif
`;

/** After `<skinning_vertex>` (before FLESH1's dents): the DQS position mixed in. */
export const LIVING_POSITION = /* glsl */ `
#ifdef USE_SKINNING
	if ( ssDqW > 0.001 ) {
		vec3 ssDp = ssDqS * ssDqTransform( ssDqR, ssDqD, skinVertex.xyz );
		transformed = mix( transformed, ( bindMatrixInverse * vec4( ssDp, 1.0 ) ).xyz, ssDqW );
	}
#endif
`;

/** Inserts the FLESH2 chunks into a vertex shader that has three's skinning includes (skinnormal is optional). */
export function insertLiving(vs: string, replace: (source: string, search: string, replacement: string, context: string) => string): string {
  let out = replace(vs, '#include <skinbase_vertex>', `#include <skinbase_vertex>\n${LIVING_SKINBASE}`, 'living skinbase');
  if (out.includes('#include <skinnormal_vertex>')) out = out.replace('#include <skinnormal_vertex>', LIVING_SKINNORMAL);
  out = replace(out, '#include <morphtarget_vertex>', `#include <morphtarget_vertex>\n${LIVING_OFFSET}`, 'living offset');
  return out;
}

export interface LivingFrame {
  on: boolean;
  /** Displacement of every living region (m; LIVING_REGIONS order). */
  values: Float32Array;
}

/** Writes the living amounts into the tail (after packSoftFrame wrote the header). */
export function packLiving(tail: Float32Array, frame: LivingFrame): void {
  tail[2] = frame.on ? 1 : 0;
  for (let i = 0; i < LIVING_TEXELS * 4; i++) tail[LIVING_BASE * 4 + i] = frame.on ? frame.values[i] ?? 0 : 0;
}

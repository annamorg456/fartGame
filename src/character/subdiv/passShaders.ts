// The GLSL of SMOOTH1's passes (SPEC §5.9; moved out of deformPass.ts in PERF4): the deform pass draws the skinned,
// morphed, soft-tissue cage as points into a float texture (one texel per input vertex: position and normal, MRT);
// each stencil pass sums the baked stencils of the previous level's texture, geomorphing the level being blended in.
// QR9: the normal texture's w carries the garment wrinkle strength (clothShader.ts), summed like the normal.
import { LIVING_PARS, SOFT_TISSUE_PARS, SOFT_TISSUE_POSITION_NORMAL } from '../softTissue/deform.ts';
import { LIVING_OFFSET, LIVING_POSITION, LIVING_SKINBASE, LIVING_SKINNORMAL } from '../softTissue/living.ts';
import { SUBDIV_TEX_WIDTH } from './subdivMesh.ts';

const W = SUBDIV_TEX_WIDTH;
/** The pass shader loops over at most this many stencil entries (level 2 of the bodies needs about 20). */
const MAX_STENCIL = 48;

export const DEFORM_VERTEX = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
${SOFT_TISSUE_PARS}
${LIVING_PARS}
uniform float uRows;
flat out vec3 vPos;
flat out vec3 vNrm;
flat out float vWr;
void main() {
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
${LIVING_SKINBASE}
${LIVING_SKINNORMAL}
	#include <begin_vertex>
	#include <morphtarget_vertex>
${LIVING_OFFSET}
	#include <skinning_vertex>
${LIVING_POSITION}
${SOFT_TISSUE_POSITION_NORMAL}
	vPos = transformed;
	vNrm = objectNormal;
	vWr = 0.0;
#if defined( USE_SKINNING ) && defined( SS_CLOTH_PARS )
	vWr = ssWrinkleStrength();
#endif
	int id = gl_VertexID;
	gl_Position = vec4( ( float( id % ${W} ) + 0.5 ) / ${W}.0 * 2.0 - 1.0, ( float( id / ${W} ) + 0.5 ) / uRows * 2.0 - 1.0, 0.0, 1.0 );
	gl_PointSize = 1.0;
}`;

export const OUT_FRAGMENT = /* glsl */ `
precision highp float;
flat in vec3 vPos;
flat in vec3 vNrm;
flat in float vWr;
layout( location = 0 ) out highp vec4 oPos;
layout( location = 1 ) out highp vec4 oNrm;
void main() {
	oPos = vec4( vPos, 1.0 );
	oNrm = vec4( vNrm, vWr );
}`;

export const STENCIL_VERTEX = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uPrevPos;
uniform sampler2D uPrevNrm;
uniform sampler2D uOffsets;
uniform sampler2D uEntries;
uniform sampler2D uParents;
uniform float uMorph;
uniform float uRows;
flat out vec3 vPos;
flat out vec3 vNrm;
flat out float vWr;
ivec2 texel( int i ) { return ivec2( i % ${W}, i / ${W} ); }
void main() {
	int id = gl_VertexID;
	vec2 oc = texelFetch( uOffsets, texel( id ), 0 ).xy;
	int start = int( oc.x + 0.5 );
	int count = int( oc.y + 0.5 );
	vec3 p = vec3( 0.0 );
	vec4 n = vec4( 0.0 );
	for ( int k = 0; k < ${MAX_STENCIL}; k ++ ) {
		if ( k >= count ) break;
		vec2 e = texelFetch( uEntries, texel( start + k ), 0 ).xy;
		ivec2 t = texel( int( e.x + 0.5 ) );
		p += e.y * texelFetch( uPrevPos, t, 0 ).xyz;
		n += e.y * texelFetch( uPrevNrm, t, 0 );
	}
	if ( uMorph < 0.9999 ) {
		vec4 par = texelFetch( uParents, texel( id ), 0 );
		vec3 lp = vec3( 0.0 );
		vec4 ln = vec4( 0.0 );
		float c = 0.0;
		for ( int j = 0; j < 4; j ++ ) {
			if ( par[ j ] < 0.0 ) continue;
			ivec2 t = texel( int( par[ j ] + 0.5 ) );
			lp += texelFetch( uPrevPos, t, 0 ).xyz;
			ln += texelFetch( uPrevNrm, t, 0 );
			c += 1.0;
		}
		p = mix( lp / max( c, 1.0 ), p, uMorph );
		n = mix( ln / max( c, 1.0 ), n, uMorph );
	}
	vPos = p;
	vNrm = n.xyz;
	vWr = n.w;
	gl_Position = vec4( ( float( id % ${W} ) + 0.5 ) / ${W}.0 * 2.0 - 1.0, ( float( id / ${W} ) + 0.5 ) / uRows * 2.0 - 1.0, 0.0, 1.0 );
	gl_PointSize = 1.0;
}`;


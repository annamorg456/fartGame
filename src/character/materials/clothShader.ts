// GPU side of QR9's clothing motion and dynamic wrinkles (SPEC §43.9).
// - Motion (`CLOTH_PARS`, inside FLESH1's SOFT_TISSUE_PARS so the garment's own material, the shared depth/distance
//   materials and SMOOTH1's deform pass all move alike): after the region offsets, a garment vertex linked to chains
//   (`ssGarment.z` = packed chain pair and blend, clothChains.ts) is re-skinned in world space from the skinned chain to
//   the solved one: bone k = rotation + translation from the character's bone-texture tail (tailLayout.ts CLOTH block),
//   blended between neighbouring bones by u = (root height − rest height) / span and faded in from the root. Normals
//   rotate alike (in ssSoftDeform for the deform pass; `ssClothNormal` before `<defaultnormal_vertex>` at level 0).
// - Wrinkles: `ssWrinkleStrength()` = the vertex's zone weight (`ssGarment.w`, wrinkles.ts) × its joint's amount (tail);
//   the garment patch draws ridges across the limb from the `_wrinkle` shading attribute (axial, around): a derivative
//   bump of a sine plus a little cavity darkening, faded out by footprint (SPEC §34.7: smooth, bounded, no noise). The
//   smooth levels get the strength through the deform pass's normal texture (.w), summed by the stencil passes.
// Without the CLOTH magic in the tail (thumbnails, QA pages, before the first frame) nothing moves or wrinkles.
import type { Material } from 'three';
import { WRINKLE_HEIGHT, WRINKLE_WAVELENGTH } from '../outfit/wrinkles.ts';
import { CLOTH_BASE, CLOTH_CHAIN_BASE, CLOTH_CHAIN_TEXELS, CLOTH_MAGIC, CLOTH_WRINKLE_BASE } from '../softTissue/tailLayout.ts';
import { GARMENT_ATTRIBUTE } from './contactPush.ts';
import { CLOTH3_OFF, FOLD_ANISOTROPY, FOLD_FADE, FOLD_HEAD, foldUniformsOf } from './foldShader.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

/**
 * The garment's shading attribute, added before SMOOTH1 builds: (axial coordinate along the limb, angle around it) for
 * QR9's wrinkles, (fold phase in cycles, fold weight) for CLOTH3's static folds (foldMaps.ts).
 */
export const WRINKLE_ATTRIBUTE = '_wrinkle';

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const G = GARMENT_ATTRIBUTE;

/** Declarations inside SOFT_TISSUE_PARS (after ssSoftTexel and the `ssGarment` attribute). */
export const CLOTH_PARS = /* glsl */ `
#define SS_CLOTH_PARS
vec3 ssClothRot( vec4 q, vec3 v ) {
	vec3 t = 2.0 * cross( q.xyz, v );
	return v + q.w * t + cross( q.xyz, t );
}
bool ssClothDecode( out float a, out float b, out float wB ) {
	float v = ${G}.z;
	a = - 1.0;
	b = - 1.0;
	wB = 0.0;
	if ( v < 0.5 ) return false;
	if ( abs( ssSoftTexel( ${CLOTH_BASE} ).x - ${f(CLOTH_MAGIC)} ) > 0.5 || ssSoftTexel( ${CLOTH_BASE} ).y < 0.5 ) return false;
	float whole = floor( v + 1e-4 );
	a = mod( whole, 64.0 ) - 1.0;
	b = floor( whole / 64.0 + 1e-4 ) - 1.0;
	wB = clamp( ( v - whole ) / 0.9, 0.0, 1.0 );
	return a > - 0.5 || b > - 0.5;
}
void ssClothChainAdd( float chain, float w, vec3 p, vec3 n, float restY, inout vec3 accP, inout vec3 accN ) {
	if ( w <= 0.0 ) return;
	int base = ${CLOTH_CHAIN_BASE} + int( max( chain, 0.0 ) + 0.5 ) * ${CLOTH_CHAIN_TEXELS};
	vec4 info = chain > - 0.5 ? ssSoftTexel( base + 6 ) : vec4( 0.0 );
	if ( info.w < 0.5 ) {
		accP += w * p;
		accN += w * n;
		return;
	}
	float u = clamp( ( info.x - restY ) / max( info.y, 1e-4 ), 0.0, 1.0 );
	float s = u * 3.0 - 0.5;
	int k0 = int( clamp( floor( s ), 0.0, 2.0 ) );
	int k1 = min( k0 + 1, 2 );
	float fk = clamp( s - float( k0 ), 0.0, 1.0 );
	vec4 q0 = ssSoftTexel( base + k0 );
	vec4 q1 = ssSoftTexel( base + k1 );
	vec3 t0 = ssSoftTexel( base + 3 + k0 ).xyz;
	vec3 t1 = ssSoftTexel( base + 3 + k1 ).xyz;
	float fade = smoothstep( 0.0, max( info.z, 1e-3 ), u );
	accP += w * mix( p, mix( ssClothRot( q0, p ) + t0, ssClothRot( q1, p ) + t1, fk ), fade );
	accN += w * mix( n, mix( ssClothRot( q0, n ), ssClothRot( q1, n ), fk ), fade );
}
float ssClothRestY() {
	return ( bindMatrix * vec4( position, 1.0 ) ).y;
}
bool ssClothMove( inout vec3 wp, inout vec3 wn ) {
	float a, b, wB;
	if ( ! ssClothDecode( a, b, wB ) ) return false;
	float restY = ssClothRestY();
	vec3 accP = vec3( 0.0 );
	vec3 accN = vec3( 0.0 );
	ssClothChainAdd( a, 1.0 - wB, wp, wn, restY, accP, accN );
	ssClothChainAdd( b, wB, wp, wn, restY, accP, accN );
	wp = accP;
	wn = normalize( accN + vec3( 0.0, 1e-6, 0.0 ) );
	return true;
}
void ssClothNormal( inout vec3 nrm ) {
	float a, b, wB;
	if ( ! ssClothDecode( a, b, wB ) ) return;
	mat3 m3 = mat3( modelMatrix );
	float s2 = max( dot( m3[ 0 ], m3[ 0 ] ), 1e-8 );
	vec3 accP = vec3( 0.0 );
	vec3 accN = vec3( 0.0 );
	float restY = ssClothRestY();
	ssClothChainAdd( a, 1.0 - wB, vec3( 0.0 ), m3 * nrm, restY, accP, accN );
	ssClothChainAdd( b, wB, vec3( 0.0 ), m3 * nrm, restY, accP, accN );
	nrm = transpose( m3 ) * accN / s2;
}
float ssWrinkleStrength() {
	float v = ${G}.w;
	if ( v < 0.5 ) return 0.0;
	if ( abs( ssSoftTexel( ${CLOTH_BASE} ).x - ${f(CLOTH_MAGIC)} ) > 0.5 ) return 0.0;
	float zone = floor( v + 1e-4 );
	float weight = clamp( ( v - zone ) / 0.9, 0.0, 1.0 );
	int z = int( zone + 0.5 ) - 1;
	vec4 t = ssSoftTexel( ${CLOTH_WRINKLE_BASE} + z / 4 );
	int c = z - ( z / 4 ) * 4;
	float amount = c == 0 ? t.x : ( c == 1 ? t.y : ( c == 2 ? t.z : t.w ) );
	return clamp( weight * amount, 0.0, 1.0 );
}
`;

/** Level-0 normal hook (plain materials): before `<defaultnormal_vertex>`, after FLESH2's DQS normal. */
export const CLOTH_NORMAL = /* glsl */ `
#ifdef USE_SKINNING
	ssClothNormal( objectNormal );
#endif
#include <defaultnormal_vertex>`;

const WRINKLE_VERTEX = /* glsl */ `
	vSsWrinkle = vec3( 0.0, ${WRINKLE_ATTRIBUTE}.xy );
	vSsFold = ${WRINKLE_ATTRIBUTE}.zw;
#if defined( USE_INSTANCING )
	vSsWrinkle.x = texelFetch( ssSubNrm, ssSubTexel(), 0 ).w;
#elif defined( USE_SKINNING ) && defined( SS_CLOTH_PARS )
	vSsWrinkle.x = ssWrinkleStrength();
#endif`;

// QR9's dynamic wrinkles plus CLOTH3's static folds (foldShader.ts): the height and its screen derivatives are taken in
// uniform control flow; the bump applies only where there is any (no NaN from degenerate derivatives elsewhere).
const WRINKLE_FRAGMENT = /* glsl */ `
	{
		float ws = clamp( vSsWrinkle.x, 0.0, 1.0 );
		float wvis = 1.0 - smoothstep( ${f(WRINKLE_WAVELENGTH * 0.2)}, ${f(WRINKLE_WAVELENGTH * 0.45)}, fwidth( vSsWrinkle.y ) );
		float wsv = ws * wvis;
		float wphase = 6.2831853 * ( vSsWrinkle.y + 0.006 * sin( 2.0 * vSsWrinkle.z + 1.3 ) + 0.003 * sin( 5.0 * vSsWrinkle.z ) ) / ${f(WRINKLE_WAVELENGTH)};
		float wr = sin( wphase );
		float fvis = 1.0 - smoothstep( ssFoldFade.x, ssFoldFade.y, fwidth( vSsFold.x ) );
		float fw = clamp( vSsFold.y, 0.0, 1.0 ) * fvis * ( 1.0 - ssCloth3Off );
		float fc = 0.5 + 0.5 * cos( 6.2831853 * vSsFold.x );
		float fprof = pow( max( fc, 1e-4 ), ssFoldSharp );
		float h = ssFoldHeight * fw * ( 1.0 + ssFoldDeepen * ws ) * fprof + ${f(WRINKLE_HEIGHT)} * ssWrinkleScale * wsv * wr;
		vec3 sx = dFdx( - vViewPosition );
		vec3 sy = dFdy( - vViewPosition );
		float hx = dFdx( h );
		float hy = dFdy( h );
		if ( fw + wsv > 0.002 ) {
			vec3 r1 = cross( sy, normal );
			vec3 r2 = cross( normal, sx );
			float det = dot( sx, r1 ) * faceDirection;
			vec3 grad = sign( det ) * ( hx * r1 + hy * r2 );
			vec3 nb = abs( det ) * normal - grad;
			if ( dot( nb, nb ) > 1e-30 ) {
				normal = normalize( nb );
				float gl = length( grad );
				if ( gl > 1e-20 ) {
					ssFoldT = normalize( cross( normal, grad / gl ) + 1e-6 );
					ssFoldTW = clamp( fw * 2.0, 0.0, 1.0 );
				}
			}
			diffuseColor.rgb *= 1.0 - 0.14 * wsv * smoothstep( 0.2, 1.0, - wr ) - ssFoldCavity * fw * ( 1.0 - fc ) * ( 1.0 - fc );
			diffuseColor.rgb = mix( diffuseColor.rgb, min( diffuseColor.rgb * 1.3 + 0.04, vec3( 1.0 ) ), clamp( ssFoldWear * 1.6 * fw * fprof, 0.0, 0.4 ) );
		}
	}`;

/**
 * Adds the dynamic wrinkles and CLOTH3's static folds to a garment material (idempotent; the geometry needs
 * `_wrinkle` (vec4) and `ssGarment`). The fold uniforms are the material's fabric's (foldShader.ts).
 */
export function patchGarmentWrinkles(material: Material): void {
  const data = material.userData as { ssPatches?: Map<string, unknown> };
  if (data.ssPatches instanceof Map && data.ssPatches.has('ss-wrinkle')) return;
  const folds = foldUniformsOf(material);
  addShaderPatch(material, 'ss-wrinkle', (shader) => {
    if (!shader.fragmentShader.includes('#include <normal_fragment_maps>')) return;
    Object.assign(shader.uniforms, folds, { ssFoldFade: FOLD_FADE, ssCloth3Off: CLOTH3_OFF });
    shader.vertexShader = `attribute vec4 ${WRINKLE_ATTRIBUTE};
varying vec3 vSsWrinkle;
varying vec2 vSsFold;
${replaceOnce(
      shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
${WRINKLE_VERTEX}`, 'wrinkle varyings')}`;
    let fs = replaceOnce(shader.fragmentShader, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>${WRINKLE_FRAGMENT}`, 'wrinkle normal');
    if (fs.includes('#include <lights_physical_fragment>')) {
      fs = replaceOnce(fs, '#include <lights_physical_fragment>', `#include <lights_physical_fragment>${FOLD_ANISOTROPY}`, 'fold anisotropy');
    }
    shader.fragmentShader = `varying vec3 vSsWrinkle;
${FOLD_HEAD}${fs}`;
  });
}

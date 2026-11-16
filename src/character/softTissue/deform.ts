// GPU side of FLESH1 (SPEC §39.2). The per-character soft-tissue data (region offsets and contact primitives, world
// space) lives in a tail of the character's bone texture: three.js binds that texture per drawn object, so the shared
// garment and underlayer materials, the shadow materials and SMOOTH1's deform pass all read the right character's data
// with no per-character material copies. The tail is the last SOFT_TEXELS texels (a magic number in the first one);
// meshes without it (thumbnails, QA pages, before the first frame) are left untouched.
// The chunk runs right after skinning (`transformed` in the mesh's space): plain materials deform the position (the
// skinned cage at level 0, and its shadows), the deform pass also bends the normal, so SMOOTH1 subdivides the dented,
// settled surface into smooth curves.
// FLESH2 (SPEC §39.4, living.ts) rides along: DQS blend, flex and breathing in the same materials and tail.
import { DataTexture, FloatType, type Material, MeshDepthMaterial, MeshDistanceMaterial, RGBADepthPacking, RGBAFormat, type Skeleton } from 'three';
import { CLOTH_NORMAL, CLOTH_PARS } from '../materials/clothShader.ts';
import { GARMENT_PUSH_PARS } from '../materials/contactPush.ts';
import { addShaderPatch, replaceOnce } from '../materials/shaderPatch.ts';
import { BASE_SOFTNESS, HARD_DEPTH, MAX_CONTACTS, type ResolvedContact, SOFT_DEPTH } from './contacts.ts';
import { insertLiving, LIVING_POSITION, type LivingFrame, livingPars, packLiving } from './living.ts';
import { REGION_COUNT } from './regions.ts';
import { CONTACT_BASE, REGION_BASE, SOFT_MAGIC as MAGIC, SOFT_TEXELS, tailFetchGlsl } from './tailLayout.ts';

/** Texels (vec4) reserved at the end of the bone texture (tailLayout.ts: FLESH1, FLESH2 and CLIP2 data). */
export { SOFT_TEXELS };
export const SOFT_ATTRIBUTE = 'ssSoft';

/** Declarations (after skinning_pars_vertex: needs boneTexture and modelMatrix). */
export const SOFT_TISSUE_PARS = /* glsl */ `
#ifdef USE_SKINNING
attribute vec4 ${SOFT_ATTRIBUTE};
${tailFetchGlsl('ssSoftTexel')}
${GARMENT_PUSH_PARS}
${CLOTH_PARS}
void ssSoftDeform( inout vec3 pos, inout vec3 nrm ) {
	vec4 head = ssSoftTexel( 0 );
	if ( abs( head.x - ${MAGIC}.0 ) > 0.5 ) return;
	mat3 m3 = mat3( modelMatrix );
	float s2 = max( dot( m3[ 0 ], m3[ 0 ] ), 1e-8 );
	vec3 wp = ( modelMatrix * vec4( pos, 1.0 ) ).xyz;
	vec3 wn = normalize( m3 * nrm );
	vec4 w = ${SOFT_ATTRIBUTE};
	if ( w.x > 0.0 ) wp += w.x * ssSoftTexel( ${REGION_BASE} + int( w.y + 0.5 ) ).xyz;
	if ( w.z > 0.0 ) wp += w.z * ssSoftTexel( ${REGION_BASE} + int( w.w + 0.5 ) ).xyz;
	// QR9 (clothShader.ts): loose garments swing on their spring chains before the dents and the push.
	bool ssMoved = ssClothMove( wp, wn );
	float soft = clamp( w.x + w.z, 0.0, 1.0 );
	float limit = ( ${HARD_DEPTH} + ${(SOFT_DEPTH - HARD_DEPTH).toFixed(4)} * max( ${BASE_SOFTNESS.toFixed(3)}, soft ) ) * head.w;
	float bulgeSoft = 0.3 + 0.7 * soft;
	int count = int( head.y + 0.5 );
	vec3 push = vec3( 0.0 );
	float ssFlat = 0.0;
	vec3 flatN = wn;
	for ( int c = 0; c < ${MAX_CONTACTS}; c ++ ) {
		if ( c >= count ) break;
		vec4 a = ssSoftTexel( ${CONTACT_BASE} + c * 3 );
		vec4 b = ssSoftTexel( ${CONTACT_BASE + 1} + c * 3 );
		vec4 d = ssSoftTexel( ${CONTACT_BASE + 2} + c * 3 );
		vec3 n;
		float s;
		float lateral = 1.0;
		if ( a.x < 0.5 ) {
			n = d.xyz;
			vec3 rel = wp - b.xyz;
			s = dot( rel, n );
			lateral = 1.0 - smoothstep( d.w * 0.85, d.w, length( rel - n * s ) );
		} else {
			vec3 r = wp - b.xyz;
			float l = max( length( r ), 1e-5 );
			n = r / l;
			s = l - b.w;
		}
		if ( lateral <= 0.0 ) continue;
		if ( s < 0.0 ) {
			float amount = min( - s, limit ) * ( 1.0 - smoothstep( 0.08, 0.14, - s ) ) * lateral;
			push += n * amount;
			float f = smoothstep( 0.0, 0.003, amount );
			if ( f > ssFlat ) { ssFlat = f; flatN = - n; }
		} else if ( s < a.z && a.w > 0.0 ) {
			float u = s / a.z;
			push += wn * ( a.w * 6.75 * u * ( 1.0 - u ) * ( 1.0 - u ) * lateral * bulgeSoft );
		}
	}
	wp += push;
	// CLIP2 (contactPush.ts): garments are pushed out of the contacts, keeping their gap over the dented body.
	ssGarmentPush( wp, count );
	pos = ( transpose( m3 ) * ( wp - modelMatrix[ 3 ].xyz ) ) / s2;
	if ( ssFlat > 0.0 ) nrm = normalize( transpose( m3 ) * normalize( mix( wn, flatN, ssFlat * 0.85 ) ) );
	else if ( ssMoved ) nrm = normalize( transpose( m3 ) * wn );
}
#endif
`;

/** FLESH2 declarations (after SOFT_TISSUE_PARS). */
export const LIVING_PARS = livingPars(MAGIC);

/** The call after `<skinning_vertex>`: positions only (plain materials) or with the normal (the deform pass). */
export const SOFT_TISSUE_POSITION = /* glsl */ `
#ifdef USE_SKINNING
	{ vec3 ssN = vec3( 0.0, 1.0, 0.0 ); ssSoftDeform( transformed, ssN ); }
#endif`;
export const SOFT_TISSUE_POSITION_NORMAL = /* glsl */ `
#ifdef USE_SKINNING
	ssSoftDeform( transformed, objectNormal );
#endif`;

/** Adds the soft-tissue deformation to a skinned material (idempotent; shared materials are fine). */
export function patchSoftTissue(material: Material): void {
  const data = material.userData as { ssPatches?: Map<string, unknown> };
  if (data.ssPatches instanceof Map && data.ssPatches.has('ss-soft')) return;
  addShaderPatch(material, 'ss-soft', (shader) => {
    let vs = replaceOnce(shader.vertexShader, '#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${SOFT_TISSUE_PARS}\n${LIVING_PARS}`, 'soft pars');
    vs = replaceOnce(vs, '#include <skinning_vertex>', `#include <skinning_vertex>\n${LIVING_POSITION}\n${SOFT_TISSUE_POSITION}`, 'soft deform');
    // FLESH2: DQS blend, flex and breathing (living.ts) in the same skinned materials.
    vs = insertLiving(vs, replaceOnce);
    // QR9: the cloth chains turn the level-0 normal too (after FLESH2's DQS normal).
    if (vs.includes('#include <defaultnormal_vertex>')) vs = vs.replace('#include <defaultnormal_vertex>', CLOTH_NORMAL);
    shader.vertexShader = vs;
  });
}

let sharedShadow: { depth: MeshDepthMaterial; distance: MeshDistanceMaterial } | null = null;

/** Shadow materials with the deformation for skinned garments drawn as cages (shared: the data is per skeleton). */
export function softShadowMaterials(): { depth: MeshDepthMaterial; distance: MeshDistanceMaterial } {
  if (!sharedShadow) {
    const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    const distance = new MeshDistanceMaterial();
    patchSoftTissue(depth);
    patchSoftTissue(distance);
    sharedShadow = { depth, distance };
  }
  return sharedShadow;
}

/**
 * Gives the skeleton a bone texture with the soft-tissue tail (idempotent) and returns the tail (SOFT_TEXELS × 4
 * floats, a view into the texture data). three.js keeps the texture: it only builds one when there is none.
 */
export function softTail(skeleton: Skeleton): Float32Array {
  const bones = skeleton.bones.length;
  const texture = skeleton.boneTexture;
  if (texture && (texture.userData as { ssSoft?: boolean }).ssSoft) {
    const data = texture.image.data as Float32Array;
    return data.subarray(data.length - SOFT_TEXELS * 4);
  }
  let size = Math.sqrt(bones * 4 + SOFT_TEXELS);
  size = Math.max(4, Math.ceil(size / 4) * 4);
  const data = new Float32Array(size * size * 4);
  if (skeleton.boneMatrices) data.set(skeleton.boneMatrices.subarray(0, bones * 16));
  const next = new DataTexture(data, size, size, RGBAFormat, FloatType);
  next.userData = { ssSoft: true };
  next.needsUpdate = true;
  texture?.dispose();
  skeleton.boneMatrices = data;
  skeleton.boneTexture = next;
  return data.subarray(data.length - SOFT_TEXELS * 4);
}

export interface SoftFrame {
  /** World offsets of every region (3 floats per region). */
  offsets: Float32Array;
  contacts: readonly ResolvedContact[];
  /** Body dent scale (secondaryMotion.ts dentScale). */
  dentScale: number;
  /** FLESH2: flex and breathing amounts (absent = off). */
  living?: LivingFrame;
}

/** Packs a frame into the tail layout read by SOFT_TISSUE_PARS. */
export function packSoftFrame(tail: Float32Array, frame: SoftFrame): void {
  tail.fill(0);
  const count = Math.min(MAX_CONTACTS, frame.contacts.length);
  tail.set([MAGIC, count, 0, frame.dentScale], 0);
  for (let r = 0; r < REGION_COUNT; r++) {
    const o = (REGION_BASE + r) * 4;
    tail[o] = frame.offsets[r * 3] ?? 0;
    tail[o + 1] = frame.offsets[r * 3 + 1] ?? 0;
    tail[o + 2] = frame.offsets[r * 3 + 2] ?? 0;
  }
  for (let i = 0; i < count; i++) {
    const c = frame.contacts[i]!;
    const o = (CONTACT_BASE + i * 3) * 4;
    tail.set([c.kind === 'plane' ? 0 : 1, c.depth, c.ring, c.bulge], o);
    tail.set([c.point[0], c.point[1], c.point[2], c.radius], o + 4);
    tail.set([c.normal[0], c.normal[1], c.normal[2], c.extent], o + 8);
  }
  if (frame.living) packLiving(tail, frame.living);
}

/** Turns the deformation off for this skeleton (no magic number). */
export function clearSoftFrame(tail: Float32Array): void {
  tail.fill(0);
}

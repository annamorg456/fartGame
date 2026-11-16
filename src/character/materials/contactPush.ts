// GPU side of CLIP2's garment and hair push-out (SPEC §41; the math and its CPU mirrors are in
// interaction/contacts/garmentPush.ts and hairPush.ts). Both read the character's soft-tissue tail of the bone texture
// (softTissue/tailLayout.ts): FLESH1's contact primitives, plus CLIP2's own block (loose-garment weight, the
// character's neck/chest/shoulder capsules and the hair-only planes such as the pillow under the head).
// - Garments: `ssGarmentPush` runs inside FLESH1's ssSoftDeform (deform.ts) right after the dent, so every material
//   that deforms a garment (its own, the shared depth/distance materials, SMOOTH1's deform pass) pushes alike. Only
//   vertices with the `ssGarment` attribute (gap > 0) move; the body has the attribute at 0.
// - Hair: its own patch right before `<project_vertex>` on the hair material and (HAIR1) its depth/distance materials,
//   after the skinning and HAIR1's hair motion (the hair is skinned to the same skeleton).
// Without the CLIP2 magic in the tail nothing moves.
import type { Material } from 'three';
import type { ContactPrimitive, Vec3 } from '../softTissue/contacts.ts';
import { MAX_CONTACTS } from '../softTissue/contacts.ts';
import {
  CLIP_BASE, CLIP_CAPSULE_BASE, CLIP_MAGIC, CLIP_PLANE_BASE, CLIP_TEXELS, CONTACT_BASE, MAX_PUSH_CAPSULES, MAX_PUSH_PLANES,
  SOFT_MAGIC, tailFetchGlsl,
} from '../softTissue/tailLayout.ts';
import { FLOOR_EXTENT, GARMENT_GAP_MAX, GARMENT_GAP_MIN, PUSH_FADE_LOOSE, PUSH_FADE_TIGHT } from '../../interaction/contacts/garmentPush.ts';
import { HAIR_OFFSET, HAIR_PLANE_FADE, HAIR_SPHERE_FADE, type PushCapsule } from '../../interaction/contacts/hairPush.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

export const GARMENT_ATTRIBUTE = 'ssGarment';

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** Signed distance to FLESH1 contact `c` (fetched with `fetch`): sets n, s and lateral; `floor` is true for the floor. */
const contactDistance = (fetch: string): string => /* glsl */ `
		vec4 a = ${fetch}( ${CONTACT_BASE} + c * 3 );
		vec4 b = ${fetch}( ${CONTACT_BASE + 1} + c * 3 );
		vec4 d = ${fetch}( ${CONTACT_BASE + 2} + c * 3 );
		vec3 n;
		float s;
		float lateral = 1.0;
		bool plane = a.x < 0.5;
		if ( plane ) {
			n = d.xyz;
			vec3 rel = wp - b.xyz;
			s = dot( rel, n );
			lateral = 1.0 - smoothstep( d.w * 0.85, d.w, length( rel - n * s ) );
		} else {
			vec3 r = wp - b.xyz;
			float l = max( length( r ), 1e-5 );
			n = r / l;
			s = l - b.w;
		}`;

/**
 * Garment push (inside SOFT_TISSUE_PARS, after ssSoftTexel): `ssGarmentPush( wp, count )` on the dented point. The
 * attribute is a vec4 since QR9: x gap, y loose flag, z packed cloth chains, w packed wrinkle zone (clothShader.ts).
 */
export const GARMENT_ATTRIBUTE_SIZE = 4;
export const GARMENT_PUSH_PARS = /* glsl */ `
attribute vec4 ${GARMENT_ATTRIBUTE};
void ssGarmentPush( inout vec3 wp, int count ) {
	if ( ${GARMENT_ATTRIBUTE}.x <= 0.0 ) return;
	vec4 clip = ssSoftTexel( ${CLIP_BASE} );
	if ( abs( clip.x - ${f(CLIP_MAGIC)} ) > 0.5 ) return;
	float loose = clamp( ${GARMENT_ATTRIBUTE}.y * clip.y, 0.0, 1.0 );
	float gap = clamp( ${GARMENT_ATTRIBUTE}.x, ${f(GARMENT_GAP_MIN)}, ${f(GARMENT_GAP_MAX)} );
	float fa = mix( ${f(PUSH_FADE_TIGHT[0])}, ${f(PUSH_FADE_LOOSE[0])}, loose );
	float fb = mix( ${f(PUSH_FADE_TIGHT[1])}, ${f(PUSH_FADE_LOOSE[1])}, loose );
	for ( int c = 0; c < ${MAX_CONTACTS}; c ++ ) {
		if ( c >= count ) break;
${contactDistance('ssSoftTexel')}
		float off = plane && d.w > ${f(FLOOR_EXTENT)} ? 0.0 : gap;
		float need = off - s;
		if ( lateral <= 0.0 || need <= 0.0 ) continue;
		wp += n * ( need * ( 1.0 - smoothstep( fa, fb, max( - s, 0.0 ) ) ) * lateral );
	}
}
`;

/** Hair push declarations (after skinning_pars_vertex). */
const HAIR_PUSH_PARS = /* glsl */ `
#ifdef USE_SKINNING
${tailFetchGlsl('ssPushTexel')}
void ssHairPushPlane( inout vec3 wp, vec3 n, float s, float lateral ) {
	float need = ${f(HAIR_OFFSET)} - s;
	if ( lateral <= 0.0 || need <= 0.0 ) return;
	wp += n * ( need * ( 1.0 - smoothstep( ${f(HAIR_PLANE_FADE[0])}, ${f(HAIR_PLANE_FADE[1])}, max( - s, 0.0 ) ) ) * lateral );
}
void ssHairPush( inout vec3 pos ) {
	vec4 head = ssPushTexel( 0 );
	if ( abs( head.x - ${f(SOFT_MAGIC)} ) > 0.5 ) return;
	vec4 clip = ssPushTexel( ${CLIP_BASE} );
	if ( abs( clip.x - ${f(CLIP_MAGIC)} ) > 0.5 ) return;
	mat3 m3 = mat3( modelMatrix );
	float s2 = max( dot( m3[ 0 ], m3[ 0 ] ), 1e-8 );
	vec3 wp = ( modelMatrix * vec4( pos, 1.0 ) ).xyz;
	int selfCount = int( clip.z + 0.5 );
	for ( int i = 0; i < ${MAX_PUSH_CAPSULES}; i ++ ) {
		if ( i >= selfCount ) break;
		vec4 ca = ssPushTexel( ${CLIP_CAPSULE_BASE} + i * 2 );
		vec4 cb = ssPushTexel( ${CLIP_CAPSULE_BASE + 1} + i * 2 );
		vec3 ab = cb.xyz - ca.xyz;
		float t = clamp( dot( wp - ca.xyz, ab ) / max( dot( ab, ab ), 1e-8 ), 0.0, 1.0 );
		vec3 r = wp - ( ca.xyz + ab * t );
		float l = length( r );
		float need = ca.w + ${f(HAIR_OFFSET)} - l;
		if ( need > 0.0 && l > 1e-5 ) wp += r / l * need;
	}
	int planeCount = int( clip.w + 0.5 );
	for ( int j = 0; j < ${MAX_PUSH_PLANES}; j ++ ) {
		if ( j >= planeCount ) break;
		vec4 pa = ssPushTexel( ${CLIP_PLANE_BASE} + j * 2 );
		vec4 pb = ssPushTexel( ${CLIP_PLANE_BASE + 1} + j * 2 );
		vec3 rel = wp - pa.xyz;
		float s = dot( rel, pb.xyz );
		ssHairPushPlane( wp, pb.xyz, s, 1.0 - smoothstep( pa.w * 0.85, pa.w, length( rel - pb.xyz * s ) ) );
	}
	int count = int( head.y + 0.5 );
	for ( int c = 0; c < ${MAX_CONTACTS}; c ++ ) {
		if ( c >= count ) break;
${contactDistance('ssPushTexel')}
		if ( plane ) {
			ssHairPushPlane( wp, n, s, lateral );
		} else if ( s < ${f(HAIR_OFFSET)} ) {
			// Follow-up #65: fading out deep inside the sphere (the proxy, not the skin; it pushed hair into its own head).
			wp += n * ( ( ${f(HAIR_OFFSET)} - s ) * ( 1.0 - smoothstep( ${f(HAIR_SPHERE_FADE[0])}, ${f(HAIR_SPHERE_FADE[1])}, max( - s, 0.0 ) ) ) );
		}
	}
	pos = ( transpose( m3 ) * ( wp - modelMatrix[ 3 ].xyz ) ) / s2;
}
#endif
`;

/** Adds the hair push to a skinned hair material (idempotent). */
export function patchHairPush(material: Material): void {
  const data = material.userData as { ssPatches?: Map<string, unknown> };
  if (data.ssPatches instanceof Map && data.ssPatches.has('ss-hair-push')) return;
  addShaderPatch(material, 'ss-hair-push', (shader) => {
    let vs = replaceOnce(shader.vertexShader, '#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${HAIR_PUSH_PARS}`, 'hair push pars');
    // HAIR1: right before projecting, so it always runs after the hair motion (inserted after <skinning_vertex>).
    vs = replaceOnce(vs, '#include <project_vertex>', '#ifdef USE_SKINNING\n\tssHairPush( transformed );\n#endif\n#include <project_vertex>', 'hair push');
    shader.vertexShader = vs;
  });
}

export interface PushFrame {
  /** Loose-garment corrective weight of the character (max of pose_sit and pose_lie, 0–1). */
  loose: number;
  /** The character's own neck, chest and shoulders for its hair (world). */
  self: readonly PushCapsule[];
  /** Hair-only planes (the pillow under the head; world). */
  planes: readonly ContactPrimitive[];
}

/** Packs CLIP2's block into the tail (after packSoftFrame, which clears the tail). */
export function packContactPush(tail: Float32Array, frame: PushFrame): void {
  tail.fill(0, CLIP_BASE * 4, (CLIP_BASE + CLIP_TEXELS) * 4);
  const self = frame.self.slice(0, MAX_PUSH_CAPSULES);
  const planes = frame.planes.filter((p) => p.kind === 'plane').slice(0, MAX_PUSH_PLANES);
  const loose = Number.isFinite(frame.loose) ? Math.min(1, Math.max(0, frame.loose)) : 0;
  tail.set([CLIP_MAGIC, loose, self.length, planes.length], CLIP_BASE * 4);
  self.forEach((c, i) => {
    const o = (CLIP_CAPSULE_BASE + i * 2) * 4;
    tail.set([c.a[0], c.a[1], c.a[2], c.radius, c.b[0], c.b[1], c.b[2], 0], o);
  });
  planes.forEach((p, j) => {
    const o = (CLIP_PLANE_BASE + j * 2) * 4;
    const n: Vec3 = p.normal;
    tail.set([p.point[0], p.point[1], p.point[2], p.extent, n[0], n[1], n[2], 0], o);
  });
}

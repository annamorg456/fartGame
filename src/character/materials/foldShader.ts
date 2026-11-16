// GPU side of CLOTH3's static folds (SPEC §40.6), drawn in QR9's garment wrinkle patch (clothShader.ts): the fold
// field (foldMaps.ts) arrives in `_wrinkle.zw` (phase in cycles, weight); per pixel the fabric's profile gives the
// height (pow of a raised cosine: crisp cotton, soft knit, stiff denim, liquid satin), deepened by QR9's joint amount
// while the nearby joint bends; the dynamic wrinkles add on top, and one derivative bump turns the sum into the normal.
// Fold valleys darken (cavity from the height), denim ridges wear lighter, and satin's anisotropic highlight turns
// along the folds (three's anisotropy with the ridge direction as its tangent). Fold detail fades by its on-screen
// size: in the editor early (the profile's `foldDetail` 'fade'), in renders only below about three pixels per fold
// (anti-aliasing; SPEC §34.7: no shimmer, everything bounded).
import { type Material, Vector2 } from 'three';
import { FOLD_FABRICS, type FoldFabric } from './foldMaps.ts';
import type { FabricId } from './garmentLook.ts';

export interface FoldUniforms {
  ssFoldHeight: { value: number };
  ssFoldSharp: { value: number };
  ssFoldCavity: { value: number };
  ssFoldWear: { value: number };
  ssFoldDeepen: { value: number };
  ssWrinkleScale: { value: number };
}

/** The fold fade window in cycles per pixel (fwidth of the phase): folds fade out between x and y. */
export type FoldDetail = 'fade' | 'exact';
export const FOLD_FADE_WINDOW: Readonly<Record<FoldDetail, readonly [number, number]>> = {
  // The editor drops folds narrower than about 8 px; renders keep them down to about 3 px (anti-aliasing only).
  fade: [0.07, 0.13],
  exact: [0.2, 0.36],
};

/**
 * Shared A/B switch for review (dev hook `ssApp.garmentDepth.setCompare`): 1 renders garments and skin as before CLOTH3
 * (no static folds, contact or overlap shadows, denim wear or rib relief; QR9's wrinkles stay).
 */
export const CLOTH3_OFF = { value: 0 };

/** Shared by every garment material; the viewport sets it from the quality profile (renders: exact). */
export const FOLD_FADE = { value: new Vector2(...FOLD_FADE_WINDOW.exact) };

/** Points the shared fade uniform at a profile value. */
export function setFoldDetail(detail: FoldDetail): void {
  const [a, b] = FOLD_FADE_WINDOW[detail];
  FOLD_FADE.value.set(a, b);
}

/** The applied fold detail (render probe). */
export const foldDetailApplied = (): FoldDetail => (Math.abs(FOLD_FADE.value.x - FOLD_FADE_WINDOW.exact[0]) < 1e-6 ? 'exact' : 'fade');

const byMaterial = new WeakMap<Material, FoldUniforms>();

function uniformsOf(fabric: FoldFabric): FoldUniforms {
  return {
    ssFoldHeight: { value: fabric.height }, ssFoldSharp: { value: fabric.sharp }, ssFoldCavity: { value: fabric.cavity },
    ssFoldWear: { value: fabric.wear }, ssFoldDeepen: { value: fabric.deepen }, ssWrinkleScale: { value: fabric.wrinkle },
  };
}

/** Gives a garment material its fabric's fold uniforms (call before the wrinkle patch compiles). */
export function setMaterialFolds(material: Material, fabric: FabricId): FoldUniforms {
  const uniforms = uniformsOf(FOLD_FABRICS[fabric] ?? FOLD_FABRICS.cotton);
  byMaterial.set(material, uniforms);
  return uniforms;
}

/** The fold uniforms of a material (cotton for materials without a look, e.g. the file's own before restyling). */
export function foldUniformsOf(material: Material): FoldUniforms {
  let uniforms = byMaterial.get(material);
  if (!uniforms) {
    uniforms = uniformsOf(FOLD_FABRICS.cotton);
    byMaterial.set(material, uniforms);
  }
  return uniforms;
}

export const FOLD_HEAD = /* glsl */ `uniform float ssFoldHeight;
uniform float ssFoldSharp;
uniform float ssFoldCavity;
uniform float ssFoldWear;
uniform float ssFoldDeepen;
uniform float ssWrinkleScale;
uniform vec2 ssFoldFade;
#ifndef SS_CLOTH3_OFF_DECL
#define SS_CLOTH3_OFF_DECL
uniform float ssCloth3Off;
#endif
varying vec2 vSsFold;
vec3 ssFoldT = vec3( 1.0, 0.0, 0.0 );
float ssFoldTW = 0.0;
`;

/**
 * Satin: the anisotropic highlight's tangent follows the fold ridges (after lights_physical_fragment). ANIME1: the
 * tangent is always made a unit vector across the normal; a degenerate UV frame (zero-area UVs, e.g. the satin glasses
 * frames) gave three's anisotropic GGX a zero or NaN tangent, and one NaN pixel turned whole frames black through bloom
 * (`!( x > eps )` also catches NaN; SPEC §34.7: HDR values stay finite).
 */
export const FOLD_ANISOTROPY = /* glsl */ `
#ifdef USE_ANISOTROPY
	{
		vec3 ssT = material.anisotropyT;
		if ( ssFoldTW > 0.0 ) {
			vec3 ssR = dot( ssFoldT, ssT ) < 0.0 ? - ssFoldT : ssFoldT;
			ssT = mix( ssT, ssR, ssFoldTW ) + normal * 1e-4;
		}
		ssT = ssT - normal * dot( ssT, normal );
		if ( !( dot( ssT, ssT ) > 1e-12 ) ) ssT = cross( normal, abs( normal.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) );
		ssT = normalize( ssT );
		material.anisotropyT = ssT;
		material.anisotropyB = cross( normal, ssT );
	}
#endif`;

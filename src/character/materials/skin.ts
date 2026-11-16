// Skin shading (SPEC §5.5, §39.1; SKIN1 extends the B1 wrap patch), patched into three's physical lighting:
// - pre-integrated diffuse: a per-channel wrap (red widest, the tone's scatter profile) scaled by the baked curvature
//   and the character's Softness; red follows the smooth normal (light scatters under the pores), blue the detailed one;
// - dual-lobe specular: a sharp oily lobe (weighted by Finish) over a broad soft one, plus a faint Fresnel fuzz;
// - detail normal (tiled pores and fine lines, `normalMap` with its own repeat) faded out where its texels get smaller
//   than a pixel, so distant skin never sparkles;
// - thickness transmission: thin parts (ears, nostrils, fingers) glow warm in backlight (follow-up #65: the bake keeps
//   the lips and eyelids thick, and the glow turned away from a light is shadowed);
// - roughness and redness zones (oily T-zone and lips, drier knuckles, elbows, knees), the blood-flow flush, the baked
//   cavity (creases, muscle definition) and a short-range contact occlusion from the body proxy capsules (thighs
//   together, arm against the torso) where the post stack's AO misses it;
// - CLOTH3: the contact shadow next to the hems of the worn outfit (a body-UV map per outfit, outfit/outfitContacts.ts),
//   darkening the diffuse light (direct partly, indirect fully) and the indirect specular;
// - the subsurface mask: while the screen-space blur (viewport/postfx/subsurface.ts) runs, skin writes its Softness
//   into the alpha channel (other opaque surfaces write 1);
// - follow-up #45 (§49.5): a glossy lipstick lowers the roughness where the skin tint's makeup step sets ssLipGloss.
// Rendering stability (SPEC §34.7): the wrap and the transmission change the diffuse term only; specular and the
// fuzz keep the true N·L; nothing adds screen-space noise and every term is bounded.
import { ShaderChunk, type MeshStandardMaterial, type Texture, Vector3, Vector4 } from 'three';
import { CLOTH3_OFF } from './foldShader.ts';
import { LIP_GLOSS } from './makeup.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

/** Capsules uploaded for the contact occlusion (BodyProxy has 12). */
export const SKIN_CAPSULES = 12;

const uniform = <T>(value: T): { value: T } => ({ value });

/**
 * Shared by every skin material: 1 while the subsurface pass reads the skin mask from the alpha channel of the frame
 * being rendered (set around the composer's scene render only, so thumbnails and Solid mode keep alpha 1).
 */
export const SKIN_MASK_OUT = uniform(0);

/**
 * Shared A/B switch for review (dev hook `ssApp.skin.setCompare`): 1 renders the skin as before SKIN1 (the B1 wrap with
 * its warm terminator, one specular lobe, no detail, zones, flush, cavity, contact or transmission; no subsurface pass).
 */
export const SKIN_LEGACY = uniform(0);

/** Alpha values the skin writes into the frame while the mask is on: SKIN_MASK_ALPHA[0] + softness × [1]. */
export const SKIN_MASK_ALPHA: readonly [number, number] = [0.25, 0.2];

export interface SkinShading {
  ssMaps: { value: Texture | null };
  ssZones: { value: Texture | null };
  ssHasMaps: { value: number };
  ssSoftness: { value: number };
  ssFinish: { value: number };
  ssWrap: { value: Vector3 };
  ssTransmit: { value: Vector3 };
  ssFlush: { value: number };
  /** QR7 (§43.7): the comic green face (0 = none) round the head (world xyz, radius m). */
  ssGreen: { value: number };
  ssGreenAt: { value: Vector4 };
  ssMuscle: { value: number };
  ssDetailRes: { value: number };
  ssCapA: { value: Vector4[] };
  ssCapB: { value: Vector4[] };
  ssCapCount: { value: number };
  ssMaskAlpha: { value: number };
  ssMaskOut: { value: number };
  ssLegacy: { value: number };
  /** CLOTH3: hem contact shadow in the body's UVs (0–1 darkening) and whether there is one. */
  ssHemShadow: { value: Texture | null };
  ssHemOn: { value: number };
}

export function createSkinShading(): SkinShading {
  return {
    ssMaps: uniform<Texture | null>(null), ssZones: uniform<Texture | null>(null), ssHasMaps: uniform(0),
    ssSoftness: uniform(0.5), ssFinish: uniform(0.35), ssWrap: uniform(new Vector3(0.53, 0.22, 0.14)),
    ssTransmit: uniform(new Vector3(0.95, 0.25, 0.1)), ssFlush: uniform(0), ssGreen: uniform(0), ssGreenAt: uniform(new Vector4(0, -100, 0, 0.25)), ssMuscle: uniform(0), ssDetailRes: uniform(512),
    ssCapA: uniform(Array.from({ length: SKIN_CAPSULES }, () => new Vector4())),
    ssCapB: uniform(Array.from({ length: SKIN_CAPSULES }, () => new Vector4())),
    ssCapCount: uniform(0), ssMaskAlpha: uniform(SKIN_MASK_ALPHA[0] + 0.5 * SKIN_MASK_ALPHA[1]), ssMaskOut: SKIN_MASK_OUT, ssLegacy: SKIN_LEGACY,
    ssHemShadow: uniform<Texture | null>(null), ssHemOn: uniform(0),
  };
}

const HEADER = /* glsl */ `#define SS_CAPSULES ${SKIN_CAPSULES}
uniform sampler2D ssMaps;
uniform sampler2D ssZones;
uniform float ssHasMaps;
uniform float ssSoftness;
uniform float ssFinish;
uniform vec3 ssWrap;
uniform vec3 ssTransmit;
uniform float ssFlush;
uniform float ssGreen;
uniform vec4 ssGreenAt;
uniform float ssMuscle;
uniform float ssDetailRes;
uniform vec4 ssCapA[ SS_CAPSULES ];
uniform vec4 ssCapB[ SS_CAPSULES ];
uniform float ssCapCount;
uniform float ssMaskAlpha;
uniform float ssMaskOut;
uniform float ssLegacy;
uniform sampler2D ssHemShadow;
uniform float ssHemOn;
#ifndef SS_CLOTH3_OFF_DECL
#define SS_CLOTH3_OFF_DECL
uniform float ssCloth3Off;
#endif
varying vec3 vSsWorld;
vec3 ssMapsS = vec3( 0.0, 1.0, 1.0 );
vec3 ssZonesS = vec3( 0.5, 0.0, 0.0 );
vec3 ssSmoothN = vec3( 0.0, 0.0, 1.0 );
vec3 ssLightRaw = vec3( 0.0 );
float ssThin = 0.0;
float ssCurv = 0.0;
// Follow-up #45 (§49.5): the lipstick's gloss, written by the skin tint's makeup step (0 = none).
#define SS_LIP_GLOSS
float ssLipGloss = 0.0;

float ssDetailFade( vec2 uv ) {
	vec2 w = fwidth( uv ) * ssDetailRes;
	return 1.0 - smoothstep( 0.8, 3.0, max( w.x, w.y ) );
}

// Occlusion of the hemisphere above (p, n) by the body proxy capsules: a sphere of radius r at distance d covers about
// (r / d)² of it (cosine-weighted); short range only. A point's own capsule lies behind it (facing 0).
float ssContact( vec3 p, vec3 n ) {
	float occ = 0.0;
	for ( int i = 0; i < SS_CAPSULES; i ++ ) {
		if ( float( i ) >= ssCapCount ) break;
		vec3 a = ssCapA[ i ].xyz;
		vec3 ab = ssCapB[ i ].xyz - a;
		float r = ssCapA[ i ].w;
		float t = clamp( dot( p - a, ab ) / max( dot( ab, ab ), 1e-6 ), 0.0, 1.0 );
		vec3 d = a + ab * t - p;
		float len = max( length( d ), 1e-4 );
		float facing = clamp( dot( n, d / len ), 0.0, 1.0 );
		float range = 1.0 - smoothstep( r * 1.2, r * 2.6, len );
		occ += facing * min( r * r / ( len * len ), 1.0 ) * range;
	}
	return 1.0 - clamp( occ * 0.85, 0.0, 0.75 );
}
`;

/** three's physical lighting with the skin's diffuse, specular, fuzz and transmission terms (SPEC §34.7 rules). */
export function skinLightsChunk(chunk: string = ShaderChunk.lights_physical_pars_fragment): string {
  let out = replaceOnce(
    chunk,
    'vec3 irradiance = dotNL * directLight.color;',
    `vec3 irradiance = dotNL * directLight.color;
	float ssNLs = dot( ssSmoothN, directLight.direction );
	float ssNLd = dot( geometryNormal, directLight.direction );
	vec3 ssNL = vec3( mix( ssNLd, ssNLs, 0.85 ), mix( ssNLd, ssNLs, 0.5 ), ssNLd );
	vec3 ssW = clamp( ssWrap * ( 0.35 + 0.65 * ssSoftness ) * ( 0.6 + min( ssCurv * 0.004, 0.5 ) ), 0.0, 0.95 );
	vec3 ssDiffuseIrradiance = saturate( ( ssNL + ssW ) / ( 1.0 + ssW ) );
	// Warm falloff: green and blue fade a little earlier toward the terminator (light leaving the skin there is red).
	ssDiffuseIrradiance *= mix( vec3( 1.0, 0.82, 0.76 ), vec3( 1.0 ), saturate( ssNLd * 2.0 ) );
	if ( ssLegacy > 0.5 ) {
		ssDiffuseIrradiance = saturate( ( ssNLd + 0.4 ) / 1.4 ) * mix( vec3( 1.0, 0.42, 0.32 ), vec3( 1.0 ), dotNL );
	}`,
    'skin pre-integrated diffuse',
  );
  out = replaceOnce(
    out,
    'vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );',
    `vec3 specularBRDF;
	if ( ssLegacy > 0.5 ) {
		specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
	} else {
		PhysicalMaterial ssLobe = material;
		ssLobe.roughness = clamp( material.roughness * 0.6, 0.18, 1.0 );
		vec3 ssSharp = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, ssLobe );
		ssLobe.roughness = clamp( material.roughness * 1.15, 0.2, 1.0 );
		vec3 ssBroad = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, ssLobe );
		specularBRDF = mix( ssBroad, ssSharp, 0.12 + 0.38 * ssFinish );
	}`,
    'skin dual-lobe specular',
  );
  out = replaceOnce(
    out,
    'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;',
    `reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;
	float ssFv = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
	reflectedLight.directSpecular += irradiance * ( 0.06 * ssFv * ssFv * ssFv * ( 1.0 - ssLegacy ) ) * vec3( 1.0, 0.97, 0.94 );`,
    'skin fuzz',
  );
  return replaceOnce(
    out,
    'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F );',
    `reflectedLight.directDiffuse += ssDiffuseIrradiance * directLight.color * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F );
	vec3 ssLt = normalize( directLight.direction + ssSmoothN * 0.35 );
	float ssBack = pow( saturate( dot( geometryViewDir, - ssLt ) ), 3.0 );
	vec3 ssTransLight = mix( directLight.color, ssLightRaw, ssThin * 0.5 );
	// Follow-up #65: the faint glow of thin parts turned away from a light takes the shadowed light (only the backlit
	// lobe ignores self-shadow), so nothing glows through a wall in the dark.
	vec3 ssTrans = ssTransLight * ssBack + directLight.color * ( 0.1 * saturate( - ssNLs ) );
	reflectedLight.directDiffuse += ssTrans * ( ssThin * ( 0.6 + 0.8 * ssSoftness ) * 1.5 * ( 1.0 - ssLegacy ) ) * ssTransmit * BRDF_Lambert( material.diffuseContribution );`,
    'skin diffuse and transmission',
  );
}

/** The light loop with an unshadowed copy of each light's color (transmission through thin parts ignores self-shadow). */
export function skinLightLoopChunk(chunk: string = ShaderChunk.lights_fragment_begin): string {
  let out = chunk;
  for (const call of [
    'getPointLightInfo( pointLight, geometryPosition, directLight );',
    'getSpotLightInfo( spotLight, geometryPosition, directLight );',
    'getSunLightInfo( sunLight, directLight );',
    'getDirectionalLightInfo( directionalLight, directLight );',
  ]) {
    out = replaceOnce(out, call, `${call}\n\t\tssLightRaw = directLight.color;`, 'skin light copy');
  }
  return out;
}

/** The normal map step with the detail fade, after keeping the smooth normal. */
export function skinNormalChunk(chunk: string = ShaderChunk.normal_fragment_maps): string {
  return `ssSmoothN = normal;\n${replaceOnce(chunk, 'mapN.xy *= normalScale;', 'mapN.xy *= normalScale * ssDetailFade( vNormalMapUv ) * ( 1.0 - ssLegacy );', 'skin detail fade')}`;
}

const AFTER_COLOR = /* glsl */ `#include <color_fragment>
#ifdef USE_MAP
	if ( ssHasMaps > 0.5 ) {
		ssMapsS = texture2D( ssMaps, vMapUv ).rgb;
		ssZonesS = texture2D( ssZones, vMapUv ).rgb;
	}
#endif
	ssCurv = ssMapsS.r * ssMapsS.r * 100.0;
	ssThin = 1.0 - smoothstep( 0.05, 0.5, ssMapsS.b );
	float ssRed = clamp( ssZonesS.g * 0.2 + ssZonesS.b * ssFlush * 0.55, 0.0, 0.7 ) * ( 1.0 - ssLegacy );
	diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.0, 0.6, 0.56 ), ssRed );
	// QR7: the comic green face, strongest on the face and fading down the neck (none at ssGreen 0).
	float ssGreenW = ssGreen * ( 1.0 - smoothstep( ssGreenAt.w * 0.55, ssGreenAt.w, distance( vSsWorld, ssGreenAt.xyz ) ) );
	diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.66, 1.0, 0.5 ), clamp( ssGreenW, 0.0, 0.85 ) );`;

const AFTER_ROUGHNESS = /* glsl */ `#include <roughnessmap_fragment>
	if ( ssLegacy < 0.5 ) roughnessFactor = clamp( roughnessFactor + ( ssZonesS.r - 0.5 ) * 0.5 + ( 0.35 - ssFinish ) * 0.3, 0.2, 0.92 );
	if ( ssLipGloss > 0.0 ) roughnessFactor = max( roughnessFactor - ${LIP_GLOSS.toFixed(2)} * ssLipGloss, min( roughnessFactor, 0.15 ) );`;

const AFTER_LIGHTS = /* glsl */ `#include <lights_fragment_end>
	if ( ssLegacy < 0.5 ) {
		float ssCav = pow( smoothstep( 0.35, 0.99, ssMapsS.g ), 1.0 + 0.8 * ssMuscle );
		float ssShade = ssCav * ssContact( vSsWorld, inverseTransformDirection( ssSmoothN, viewMatrix ) );
		vec3 ssCavTint = mix( vec3( 1.0, 0.93, 0.9 ), vec3( 1.0 ), ssCav );
		reflectedLight.directDiffuse *= mix( 1.0, ssShade, 0.6 ) * ssCavTint;
		reflectedLight.indirectDiffuse *= ssShade * ssCavTint;
		reflectedLight.directSpecular *= mix( 1.0, ssShade, 0.7 );
		reflectedLight.indirectSpecular *= ssShade;
	}
#ifdef USE_MAP
	// CLOTH3: contact shadow next to the outfit's hems (occlusion: diffuse and indirect specular only).
	if ( ssHemOn > 0.5 && ssCloth3Off < 0.5 ) {
		float ssHem = clamp( texture2D( ssHemShadow, vMapUv ).r, 0.0, 0.85 );
		reflectedLight.directDiffuse *= 1.0 - 0.7 * ssHem;
		reflectedLight.indirectDiffuse *= 1.0 - ssHem;
		reflectedLight.indirectSpecular *= 1.0 - 0.8 * ssHem;
	}
#endif`;

const AFTER_OPAQUE = /* glsl */ `#include <opaque_fragment>
	if ( ssMaskOut > 0.5 ) gl_FragColor.a = ssMaskAlpha;`;

/** Applies the skin patch to a fragment shader (exported for tests). */
export function skinFragment(source: string): string {
  let s = replaceOnce(source, '#include <lights_physical_pars_fragment>', skinLightsChunk(), 'skin lights include');
  s = replaceOnce(s, '#include <lights_fragment_begin>', skinLightLoopChunk(), 'skin light loop');
  s = replaceOnce(s, '#include <normal_fragment_maps>', skinNormalChunk(), 'skin normal');
  s = replaceOnce(s, '#include <color_fragment>', AFTER_COLOR, 'skin color');
  s = replaceOnce(s, '#include <roughnessmap_fragment>', AFTER_ROUGHNESS, 'skin roughness');
  s = replaceOnce(s, '#include <lights_fragment_end>', AFTER_LIGHTS, 'skin cavity');
  s = replaceOnce(s, '#include <opaque_fragment>', AFTER_OPAQUE, 'skin mask');
  return `${HEADER}\n${s}`;
}

export function patchSkin(material: MeshStandardMaterial, shading: SkinShading): void {
  addShaderPatch(material, 'ss-skin', (shader) => {
    Object.assign(shader.uniforms, shading, { ssCloth3Off: CLOTH3_OFF });
    shader.vertexShader = `varying vec3 vSsWorld;\n${replaceOnce(shader.vertexShader, '#include <project_vertex>',
      '#include <project_vertex>\n\tvSsWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;', 'skin world position')}`;
    shader.fragmentShader = skinFragment(shader.fragmentShader);
  });
}

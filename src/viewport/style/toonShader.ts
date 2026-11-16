// The toon shading (ANIME2 core, ANIME3 per material; SPEC §46.3): the `ss-toon` patch of a toon variant. It inlines
// three's current light loop (`ShaderChunk.lights_fragment_begin`, already carrying the stable-shadows edits) with
// anchored edits (replaceOnce: a three.js change fails loudly) that keep each punctual light's shadow factor apart
// instead of multiplying it into the light colour, and replaces the physical BRDF by the banded term:
//   b_i = ramp( saturate(N·L_i) ) thresholded by the cast shadow (shadow softness);  practicals: Fill = smooth N·L,
//   Banded = the ramp;  lit = albedo · ( A ⊙ tint  +  Σ C_i · b_i ) + highlight + rim + emissive
// The key light is the directional light whose direction is the rig's (`ssToonKeyDir`, world space). A is the
// hemisphere and ambient irradiance (no image-based light), the tint the shadow tint (skin: the skin shadow tint).
// Per material (`ssToonMat`): a lighting floor (eyes), flat shading (brows), the rim's and the highlight's share
// (toonRoles.ts). Role code behind defines: eye catchlight, hair angel ring, glass streak, flat walls, skin blush.
// No PBR specular, clearcoat, sheen or transmission. Every setting is a shared uniform or the ramp texture, so tuning
// never recompiles (D4).
import { ClampToEdgeWrapping, Color, DataTexture, LinearFilter, NoColorSpace, RGBAFormat, ShaderChunk, UnsignedByteType, Vector2, Vector3, Vector4 } from 'three';
import { replaceOnce, type ShaderPatch } from '../../character/materials/shaderPatch.ts';
import { RAMP_SIZE, normalizeRamp, rampKey, rampTexels } from '../../style/anime/ramp.ts';
import { type AnimeSettings, DEFAULT_ANIME_SETTINGS } from '../../style/anime/settings.ts';
import { highlightEdges, shadowEdge } from '../../style/anime/toon.ts';

/** The light loop's per-light shadow statements (stableShadows.ts may have added its skip inside the condition). */
const SHADOW_STATEMENT = 'directLight.color *= ( directLight.visible && receiveShadow';
/** Light info calls and whether the light can be the key (directional lights only). */
const LIGHT_INFO_CALLS = [
  ['getPointLightInfo( pointLight, geometryPosition, directLight );', false],
  ['getSpotLightInfo( spotLight, geometryPosition, directLight );', false],
  ['getSunLightInfo( sunLight, directLight );', true],
  ['getDirectionalLightInfo( directionalLight, directLight );', true],
] as const;
const RE_DIRECT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const TOON_DIRECT = 'ssToonDirect( directLight, geometryNormal, geometryViewDir, ssToonShadow, ssToonKey, diffuseColor.rgb, reflectedLight );';

function countOf(source: string, search: string): number {
  return source.split(search).length - 1;
}

/** Pure: the toon light loop made from three's chunk (throws when three's code changed). */
export function toonLightLoop(chunk: string): string {
  let s = replaceOnce(chunk, 'IncidentLight directLight;', 'IncidentLight directLight;\n\tfloat ssToonShadow = 1.0;\n\tfloat ssToonKey = 0.0;', 'toon shadow factor');
  for (const [call, canBeKey] of LIGHT_INFO_CALLS) {
    const key = canBeKey ? 'ssToonKey = ssToonIsKey( directLight.direction );' : 'ssToonKey = 0.0;';
    s = replaceOnce(s, call, `${call}\n\t\tssToonShadow = 1.0;\n\t\t${key}`, 'toon light info');
  }
  if (countOf(s, SHADOW_STATEMENT) !== LIGHT_INFO_CALLS.length) {
    throw new Error('Shader patch "toon shadows": anchor not found (three.js chunk changed?)');
  }
  s = s.split(SHADOW_STATEMENT).join('ssToonShadow = ( directLight.visible && receiveShadow');
  if (countOf(s, RE_DIRECT) !== LIGHT_INFO_CALLS.length) {
    throw new Error('Shader patch "toon direct": anchor not found (three.js chunk changed?)');
  }
  return s.split(RE_DIRECT).join(TOON_DIRECT);
}

const RAMP_SCALE = ((RAMP_SIZE - 1) / RAMP_SIZE).toFixed(6);
const RAMP_OFFSET = (0.5 / RAMP_SIZE).toFixed(6);

const PARS = /* glsl */ `
uniform sampler2D ssToonRamp;
uniform vec3 ssToonShadeTint;
uniform vec3 ssToonSkinTint;
uniform vec3 ssToonRimColor;
uniform float ssToonRimWidth;
uniform float ssToonRimKeySide;
uniform vec3 ssToonKeyDir;
uniform vec2 ssToonShadowEdge;
uniform vec3 ssToonHighlight;
uniform float ssToonPracticalBand;
uniform float ssToonEdge0;
uniform vec4 ssToonExtra;
uniform vec4 ssToonMat;
vec3 ssToonKeyColor = vec3( 0.0 );
float ssToonKeyBand = 1.0;
float ssToonKeyNdl = 1.0;
float ssToonBand( const in float x ) {
	return texture2D( ssToonRamp, vec2( clamp( x, 0.0, 1.0 ) * ${RAMP_SCALE} + ${RAMP_OFFSET}, 0.5 ) ).r;
}
float ssToonIsKey( const in vec3 dir ) {
	vec3 k = normalize( ( viewMatrix * vec4( ssToonKeyDir, 0.0 ) ).xyz );
	return step( 0.99995, dot( dir, k ) );
}
void ssToonDirect( const in IncidentLight light, const in vec3 n, const in vec3 v, const in float shadow, const in float key, const in vec3 albedo, inout ReflectedLight r ) {
	float ndl = saturate( dot( n, light.direction ) );
	float ssCast = smoothstep( ssToonShadowEdge.x, ssToonShadowEdge.y, shadow );
	float banded = mix( ssToonBand( 0.0 ), ssToonBand( ndl ), ssCast );
	float b = mix( mix( ndl * shadow, banded, ssToonPracticalBand ), banded, key );
	if ( key > 0.5 && dot( light.color, vec3( 1.0 ) ) >= dot( ssToonKeyColor, vec3( 1.0 ) ) ) {
		ssToonKeyColor = light.color;
		ssToonKeyBand = b;
		ssToonKeyNdl = ndl * ssCast;
	}
	r.directDiffuse += BRDF_Lambert( albedo ) * light.color * b;
	// The toon highlight: a hard-edged spot of the key (roles with highlights only).
	float hl = smoothstep( ssToonHighlight.y, ssToonHighlight.z, saturate( dot( n, normalize( light.direction + v ) ) ) );
	r.directDiffuse += light.color * ( hl * ssCast * step( 0.001, ndl ) * key * ssToonHighlight.x * ssToonMat.w * RECIPROCAL_PI );
}
`;

/** After the base colour: "Flat walls" lowers a room texture's contrast around its average (coarsest mip). */
const ROOM_MAP = /* glsl */ `#include <map_fragment>
#if defined( SS_TOON_ROOM ) && defined( USE_MAP )
	diffuseColor.rgb = mix( diffuse * textureLod( map, vMapUv, 16.0 ).rgb, diffuseColor.rgb, ssToonExtra.x );
#endif`;

const END = /* glsl */ `
#if defined( RE_IndirectDiffuse )
	{
#ifdef SS_TOON_SKIN
		vec3 ssToonTint = ssToonSkinTint;
#else
		vec3 ssToonTint = ssToonShadeTint;
#endif
		vec3 ssAmbient = BRDF_Lambert( diffuseColor.rgb ) * irradiance * ssToonTint;
		reflectedLight.indirectDiffuse += ssAmbient;
		// Floors (eyes never band dark) and flat roles (brows), relative to the fully lit colour.
		vec3 ssFull = BRDF_Lambert( diffuseColor.rgb ) * ( irradiance + ssToonKeyColor );
		vec3 ssNow = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
		vec3 ssFloor = ssFull * ssToonMat.x;
		reflectedLight.directDiffuse += mix( max( ssNow, ssFloor ), ssFloor, ssToonMat.y ) - ssNow;
	}
#endif
	{
		float ssRim = smoothstep( 1.0 - ssToonRimWidth, 1.0, 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ) );
		reflectedLight.directDiffuse += ssToonRimColor * ( ssRim * ssToonMat.z * mix( 1.0, ssToonKeyBand, ssToonRimKeySide ) );
	}
#ifdef SS_TOON_SKIN
	{
		// Blush band: a soft warm band along the key's shadow edge (off by default).
		float ssBlush = exp( -pow( ( ssToonKeyNdl - ssToonEdge0 ) / 0.1, 2.0 ) );
		reflectedLight.directDiffuse += BRDF_Lambert( diffuseColor.rgb ) * ssToonKeyColor * vec3( 0.55, 0.12, 0.08 ) * ( ssBlush * ssToonExtra.y );
	}
#endif
#ifdef SS_TOON_EYE
	{
		// Catchlight: a fixed dot in view space (upper right as seen from the camera).
		float ssCatch = smoothstep( 0.968, 0.976, dot( normal, vec3( 0.36, 0.42, 0.833 ) ) );
		reflectedLight.directDiffuse += vec3( ssCatch * ssToonExtra.w );
	}
#endif
#ifdef SS_TOON_HAIR
	{
		// Angel ring: a highlight band where the hair turns up toward the camera (stands in for the strand direction).
		float ssUp = normal.y;
		float ssRing = smoothstep( 0.36, 0.44, ssUp ) * ( 1.0 - smoothstep( 0.56, 0.64, ssUp ) ) * smoothstep( 0.2, 0.5, normal.z );
		reflectedLight.directDiffuse += ssToonKeyColor * ( ssRing * ssToonKeyBand * ssToonExtra.z * RECIPROCAL_PI );
	}
#endif
#ifdef SS_TOON_GLASS
	{
		// Thin toon glass: one diagonal white highlight streak across the curved side facing the camera.
		float ssS = dot( normal.xy, vec2( -0.6, 0.8 ) );
		float ssStreak = smoothstep( 0.26, 0.3, ssS ) * ( 1.0 - smoothstep( 0.42, 0.46, ssS ) ) * smoothstep( 0.1, 0.4, normal.z );
		reflectedLight.directDiffuse += vec3( 0.9 * ssStreak );
		diffuseColor.a = max( diffuseColor.a, 0.85 * ssStreak );
	}
#endif
	reflectedLight.directSpecular = vec3( 0.0 );
	reflectedLight.indirectSpecular = vec3( 0.0 );
`;

const rampTexture = new DataTexture(rampTexels(DEFAULT_ANIME_SETTINGS.shading), RAMP_SIZE, 1, RGBAFormat, UnsignedByteType);
rampTexture.magFilter = LinearFilter;
rampTexture.minFilter = LinearFilter;
rampTexture.wrapS = ClampToEdgeWrapping;
rampTexture.wrapT = ClampToEdgeWrapping;
rampTexture.generateMipmaps = false;
rampTexture.colorSpace = NoColorSpace;
rampTexture.needsUpdate = true;

/** The shared toon uniforms (every toon variant reads these objects). */
export const toonUniforms = {
  ssToonRamp: { value: rampTexture },
  ssToonShadeTint: { value: new Color(1, 1, 1) },
  ssToonSkinTint: { value: new Color(1, 1, 1) },
  ssToonRimColor: { value: new Color(0, 0, 0) },
  ssToonRimWidth: { value: 0.2 },
  ssToonRimKeySide: { value: 1 },
  /** World direction toward the key (the rig writes it each frame). */
  ssToonKeyDir: { value: new Vector3(0, 1, 0) },
  ssToonShadowEdge: { value: new Vector2(0.2, 0.8) },
  /** Strength (0 = off), N·H edge lo, hi. */
  ssToonHighlight: { value: new Vector3(0, 1, 1) },
  ssToonPracticalBand: { value: 0 },
  /** The first band edge (blush band centre). */
  ssToonEdge0: { value: 0.16 },
  /** Wall contrast ("Flat walls"), skin blush, angel ring strength, catchlight strength. */
  ssToonExtra: { value: new Vector4(1, 0, 0, 0.9) },
};

let appliedRamp = '';
const white = new Color(1, 1, 1);
const scratch = new Color();

/** Pure: the shadow-side tint multiplier (white → the tint by its strength), in linear colour. */
export function shadeTint(hex: string, strength: number, into = new Color()): Color {
  return into.copy(white).lerp(scratch.set(hex), Math.min(1, Math.max(0, strength)));
}

/** The no-room shadow floor in Anime (§46.3): its shadow drawn in the shadow tint at the tint strength. */
export const toonCatcher = { color: new Color(0, 0, 0) };
const black = new Color(0, 0, 0);

/** Texture contrast of room surfaces with "Flat walls" on (§46.3). */
export const FLAT_WALL_CONTRAST = 0.35;
const CATCHLIGHT = 0.9;

/** Writes the settings into the shared uniforms (the ramp texture only when the ramp changed). Cheap per frame. */
export function setToonSettings(settings: AnimeSettings): void {
  const shading = settings.shading;
  const key = rampKey(shading);
  if (key !== appliedRamp) {
    appliedRamp = key;
    rampTexture.image.data = rampTexels(shading);
    rampTexture.needsUpdate = true;
  }
  shadeTint(shading.shadowTint, shading.tintStrength, toonUniforms.ssToonShadeTint.value);
  shadeTint(shading.skinShadowTint, shading.tintStrength, toonUniforms.ssToonSkinTint.value);
  toonCatcher.color.copy(black).lerp(scratch.set(shading.shadowTint), Math.min(1, Math.max(0, shading.tintStrength)) * 0.6);
  toonUniforms.ssToonRimColor.value.set(shading.rim.color).multiplyScalar(shading.rim.strength);
  toonUniforms.ssToonRimWidth.value = Math.max(0.001, shading.rim.width);
  toonUniforms.ssToonRimKeySide.value = shading.rim.keySide ? 1 : 0;
  const [lo, hi] = shadowEdge(settings.light.shadowSoftness);
  toonUniforms.ssToonShadowEdge.value.x = lo;
  toonUniforms.ssToonShadowEdge.value.y = hi;
  const h = shading.highlights;
  const [hlo, hhi] = highlightEdges(h.size, shading.edgeSoftness);
  toonUniforms.ssToonHighlight.value.set(h.on ? h.strength : 0, hlo, hhi);
  toonUniforms.ssToonPracticalBand.value = settings.light.practicals === 'banded' ? 1 : 0;
  toonUniforms.ssToonEdge0.value = normalizeRamp(shading).thresholds[0] ?? 0.3;
  toonUniforms.ssToonExtra.value.set(settings.color.flatWalls ? FLAT_WALL_CONTRAST : 1, shading.skinBlush ? 1 : 0,
    h.on && h.angelRing ? h.strength : 0, h.catchlight ? CATCHLIGHT : 0);
}

/** The toon key's world direction (toward the light), written by the anime light rig each frame. */
export function setToonKeyDirection(x: number, y: number, z: number): void {
  toonUniforms.ssToonKeyDir.value.set(x, y, z).normalize();
}

/** A variant's own toon values (floor, flat, rim, highlight; toonRoles.ts), read by its program as `ssToonMat`. */
export interface ToonMaterialUniform {
  value: Vector4;
}

export function createToonMaterialUniform(): ToonMaterialUniform {
  return { value: new Vector4(0, 0, 1, 0) };
}

/**
 * The `ss-toon` patch of one variant (the shader text depends only on the source's shader and the role defines, so
 * variants with the same patch keys and defines share a program; each binds its own `ssToonMat`).
 */
export function toonPatchFor(material: ToonMaterialUniform): ShaderPatch {
  return (shader) => {
    Object.assign(shader.uniforms, toonUniforms, { ssToonMat: material });
    let fs = replaceOnce(shader.fragmentShader, 'void main() {', `${PARS}\nvoid main() {`, 'toon functions');
    if (fs.includes('#include <map_fragment>')) fs = fs.replace('#include <map_fragment>', ROOM_MAP);
    fs = replaceOnce(fs, '#include <lights_fragment_begin>', toonLightLoop(ShaderChunk.lights_fragment_begin), 'toon light loop');
    fs = replaceOnce(fs, '#include <lights_fragment_maps>', '// ANIME2 toon: no image-based light', 'toon light maps');
    fs = replaceOnce(fs, '#include <lights_fragment_end>', END, 'toon ambient');
    shader.fragmentShader = fs;
  };
}

/** A patch with shared default values (tests, and callers without their own material values). */
export const toonPatch: ShaderPatch = toonPatchFor(createToonMaterialUniform());

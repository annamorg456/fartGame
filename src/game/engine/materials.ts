// The lean runtime's fixed material set (docs/EFFICIENCY_PLAN.md §4.2): a handful of programs, all compiled behind the
// loading screen, none created during play.
//   room    lightmapped surfaces: albedo map x baked light (hue and level, BC3) x exposure; alpha cut-out by uniform; a
//           floor under the baked light (0; W3: a session lifts the baked shadow of a piece it hides)
//   basic   unlit maps (window views, blob shadows): three's MeshBasicMaterial
//   skin    skinned + expression morphs + the outfit's mask cells; light from the room's probe (L2 SH) and one key light
//   cards   skinned + morphs, alpha-tested (hair, brows, lashes), vertex colour (roots), hair tint
//   cloth   skinned, opaque (clothes, eyes): the same light as skin
//   cloud   instanced soft sprites (fart clouds), clouds.ts
//   fxaa    the post pass, renderer.ts
// Character light: albedo / pi x (SH irradiance + key colour x wrapped N.L) + a small specular, the same units as the
// Cycles bake (its diffuse light is E / pi), so baked rooms and lit characters match.
import {
  Color, DataTexture, type IUniform, Matrix3, RedFormat, ShaderMaterial, type Texture, UnsignedByteType, Vector3,
} from 'three';

import { DENT_CAPS, DENT_MAX, DENT_SOFT, DENTS, FLESH_CAPS, FLESH_MAX, FLESH_SOFT, fleshUniforms, type FleshUniforms } from './press.ts';

/** Shared by every lit material: the room light the characters stand in (set per frame by the engine). */
export const LIGHT = {
  sh: { value: Array.from({ length: 9 }, () => new Vector3()) },
  keyDir: { value: new Vector3(0.3, 0.8, 0.5).normalize() },
  keyColor: { value: new Color(0.6, 0.58, 0.55) },
  exposure: { value: 1 },
  /** A scene's own share of the exposure (the closet's inside: engine/sessionProps.ts); the world multiplies it in. */
  dim: { value: 1 },
  /** The camera-side fill (a share of the key). */
  fill: { value: 0.3 },
  /** How far the house's light has gone from one baked period to the next (the day and night cycle: house.ts setLight). */
  mix: { value: 0 },
};

/**
 * The skin's warmth (the user, 2026-11-29: "the skin tone of the girls is somewhat... white? sophie has almost the same
 * color of the wall"): the baked skin is her flat albedo, without the films' skin shader's warm scattering, so under the
 * game's light it read pale grey-cream (16-23% saturated, the walls 9-13%). The skin's albedo gets more saturation and
 * a slight warm shift, as the films' scattering gives it.
 */
export const SKIN_SATURATION = 1.45;
export const SKIN_WARM = new Color(1.04, 0.95, 0.88);

/**
 * The hair strands' contrast (E3B): the studio's card texture over its mean runs from 0 to 3.7, which under the films'
 * strand shading reads as depth; under the lean flat light it read as white and black patches (platinum most). The ratio
 * is drawn in by this power: dark hair first, then light hair (the lighter the colour, the more its gaps read as stains).
 */
export const HAIR_CONTRAST: readonly [number, number] = [0.55, 0.22];
/** Where a card is cut out: the hair; the brows and lashes (fine hairs: the same cut left them in pieces). */
const HAIR_CUT = 0.45;
const FINE_CUT = 0.2;

/** A point out of a capsule pressed into it (engine/press.ts: its rule; `p` moves, `o` is how far). */
const CAPSULE_GLSL = /* glsl */ `
vec3 outOf( vec3 p, vec4 a, vec4 b, float soft, float most ) {
	vec3 ab = b.xyz - a.xyz;
	float h = clamp( dot( p - a.xyz, ab ) / max( dot( ab, ab ), 1e-6 ), 0.0, 1.0 );
	vec3 o = p - ( a.xyz + ab * h );
	float l = length( o );
	float d = l - mix( a.w, b.w, h );
	if ( d > 0.06 || l < 1e-4 ) return vec3( 0.0 );
	return o / l * min( most, 0.5 * ( d + sqrt( d * d + soft * soft ) ) - d );
}`;

const ROOM_VERTEX = /* glsl */ `
attribute vec2 uv1;
uniform mat3 uvTransform;
varying vec2 vUv;
varying vec2 vUv1;
varying float vDent;
#ifdef SOFT
uniform int dentN;
uniform vec4 dentA[ ${DENT_CAPS} ];
uniform vec4 dentB[ ${DENT_CAPS} ];
${CAPSULE_GLSL}
#endif
void main() {
	vUv = ( uvTransform * vec3( uv, 1.0 ) ).xy;
	vUv1 = uv1;
	vDent = 0.0;
	vec4 world = modelMatrix * vec4( position, 1.0 );
	#ifdef SOFT
	for ( int i = 0; i < ${DENT_CAPS}; i ++ ) {
		if ( i >= dentN ) break;
		vec3 o = outOf( world.xyz, dentA[ i ], dentB[ i ], ${DENT_SOFT.toFixed(3)}, ${DENT_MAX.toFixed(3)} );
		world.xyz += o;
		vDent = max( vDent, length( o ) );
	}
	#endif
	gl_Position = projectionMatrix * viewMatrix * world;
}`;

const ROOM_FRAGMENT = /* glsl */ `
uniform sampler2D map;
uniform sampler2D lightMap;
uniform sampler2D lightMapB;
uniform vec3 color;
uniform float lightScale;
uniform float lightScaleB;
uniform float lightMix;
uniform float lightFloor;
uniform float exposure;
uniform float alphaCut;
varying vec2 vUv;
varying vec2 vUv1;
varying float vDent;
void main() {
	vec4 albedo = texture2D( map, vUv ) * vec4( color, 1.0 );
	if ( albedo.a < alphaCut ) discard;
	// The hue in the colour, the level in the alpha, both as square roots (game-pack house encodeLightmap).
	vec4 lm = texture2D( lightMap, vUv1 );
	vec3 light = lm.rgb * lm.rgb * max( lm.a * lm.a * lightScale, lightFloor );
	// The next period's bake while the light changes (a uniform branch: one lookup the rest of the day).
	if ( lightMix > 0.001 ) {
		vec4 lb = texture2D( lightMapB, vUv1 );
		light = mix( light, lb.rgb * lb.rgb * max( lb.a * lb.a * lightScaleB, lightFloor ), lightMix );
	}
	// Pressed in: darker, as the light is baked flat.
	light *= 1.0 - 0.3 * smoothstep( 0.008, 0.07, vDent );
	gl_FragColor = vec4( albedo.rgb * light * exposure, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;
/** A 1x1 white texture (surfaces without a map). */
export const WHITE: Texture = white;

export interface RoomUniforms {
  [key: string]: IUniform;
  map: IUniform<Texture>;
  lightMap: IUniform<Texture>;
  lightMapB: IUniform<Texture>;
  color: IUniform<Color>;
  lightScale: IUniform<number>;
  lightScaleB: IUniform<number>;
  lightMix: IUniform<number>;
  lightFloor: IUniform<number>;
  exposure: IUniform<number>;
  alphaCut: IUniform<number>;
  uvTransform: IUniform<Matrix3>;
}

/** One room surface (its own map and colour; the room's lightmap). Every instance shares one program. */
export function roomMaterial(map: Texture | null, color: Color, lightMap: Texture, lightScale: number, alphaCut: number, soft = false): ShaderMaterial {
  const uvTransform = new Matrix3();
  if (map) {
    map.updateMatrix();
    uvTransform.copy(map.matrix);
  }
  const uniforms: RoomUniforms = {
    map: { value: map ?? WHITE }, lightMap: { value: lightMap }, lightMapB: { value: lightMap }, color: { value: color.clone() },
    lightScale: { value: lightScale }, lightScaleB: { value: lightScale }, lightMix: LIGHT.mix,
    lightFloor: { value: 0 }, exposure: LIGHT.exposure, alphaCut: { value: alphaCut }, uvTransform: { value: uvTransform },
  };
  // `soft`: it gives way under the people on it (engine/press.ts).
  return new ShaderMaterial({ name: 'room', uniforms: soft ? { ...uniforms, ...DENTS } : uniforms, vertexShader: ROOM_VERTEX, fragmentShader: ROOM_FRAGMENT, ...(soft ? { defines: { SOFT: '' } } : {}) });
}

const CHAR_VERTEX = /* glsl */ `
precision highp sampler2D;
#include <common>
#include <skinning_pars_vertex>
#include <morphtarget_pars_vertex>
#ifdef USE_MASK
attribute float _maskcell;
uniform sampler2D maskTex;
#endif
#ifdef USE_CARDS
attribute vec4 color;
varying vec4 vColor;
#endif
uniform float pull;
uniform float layer;
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vPosW;
#ifndef USE_CARDS
// Soft contact (engine/press.ts): soft:  how soft the vertex is (0 without the attribute).
attribute float soft;
uniform float fleshOn;
uniform int fleshN;
uniform vec4 fleshA[ ${FLESH_CAPS} ];
uniform vec4 fleshB[ ${FLESH_CAPS} ];
uniform float headOn;
uniform sampler2D headMap;
uniform mat4 headM;
uniform vec3 headC;
${CAPSULE_GLSL}
#endif
void main() {
	vUv = uv;
	vec3 objectNormal = vec3( normal );
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	vec3 transformed = vec3( position );
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	vec4 world = modelMatrix * vec4( transformed, 1.0 );
	vNormalW = normalize( mat3( modelMatrix ) * objectNormal );
	#ifndef USE_CARDS
	if ( fleshOn > 0.5 && soft > 0.001 ) {
		vec3 push = vec3( 0.0 );
		vec3 turn = vec3( 0.0 );
		if ( headOn > 0.5 ) {
			vec3 q = ( headM * world ).xyz - headC;
			float l = length( q );
			if ( l < 0.26 && l > 1e-4 ) {
				vec2 at = vec2( atan( q.x, q.z ) / 6.28318531, acos( clamp( q.y / l, -1.0, 1.0 ) ) / 3.14159265 );
				float d = l - textureLod( headMap, at, 0.0 ).r;
				if ( d < 0.04 ) {
					vec3 g = normalize( q * mat3( headM ) );
					push += g * min( ${FLESH_MAX.toFixed(3)}, 0.5 * ( d + sqrt( d * d + ${(FLESH_SOFT * FLESH_SOFT).toExponential(4)} ) ) - d ) * soft;
					turn -= g * smoothstep( 0.012, -0.02, d );
				}
			}
		}
		world.xyz += push;
		for ( int i = 0; i < ${FLESH_CAPS}; i ++ ) {
			if ( i >= fleshN ) break;
			vec3 o = outOf( world.xyz, fleshA[ i ], fleshB[ i ], ${FLESH_SOFT.toFixed(3)}, ${FLESH_MAX.toFixed(3)} ) * soft;
			world.xyz += o;
			float far = length( o );
			if ( far > 0.004 ) turn -= o / far * smoothstep( 0.004, 0.03, far );
		}
		vNormalW = normalize( vNormalW + turn * 0.8 * soft );
	}
	#endif
	vPosW = world.xyz;
	// layer: the same for the top over the shorts (the right half of the clothes atlas: game-pack chars puts it there).
	// The clothes' depth a little toward the lens (the same spot on screen): a bend brought the skin under them through
	// the weave in specks.
	vec4 eye = viewMatrix * world;
	float away = length( eye.xyz );
	gl_Position = projectionMatrix * vec4( eye.xyz * ( 1.0 - min( ( pull + layer * step( 0.5, uv.x ) ) / max( away, 0.01 ), 0.2 ) ), 1.0 );
	#ifdef USE_CARDS
	vColor = color;
	#endif
	#ifdef USE_MASK
	int cell = int( _maskcell + 0.5 );
	if ( texelFetch( maskTex, ivec2( cell % 1024, cell / 1024 ), 0 ).r > 0.5 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
	#endif
}`;

const CHAR_FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D map;
uniform vec3 tint;
uniform vec3 sh[ 9 ];
uniform vec3 keyDir;
uniform vec3 keyColor;
uniform float exposure;
uniform float spec;
uniform float wrap;
uniform float fill;
uniform float skinSat;
uniform vec3 skinWarm;
#ifdef USE_CARDS
varying vec4 vColor;
#endif
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vPosW;
vec3 shIrradiance( vec3 n ) {
	float x = n.x, y = n.y, z = n.z;
	vec3 r = sh[ 0 ] * 0.886227;
	r += sh[ 1 ] * 2.0 * 0.511664 * y;
	r += sh[ 2 ] * 2.0 * 0.511664 * z;
	r += sh[ 3 ] * 2.0 * 0.511664 * x;
	r += sh[ 4 ] * 2.0 * 0.429043 * x * y;
	r += sh[ 5 ] * 2.0 * 0.429043 * y * z;
	r += sh[ 6 ] * ( 0.743125 * z * z - 0.247708 );
	r += sh[ 7 ] * 2.0 * 0.429043 * x * z;
	r += sh[ 8 ] * 0.429043 * ( x * x - y * y );
	return max( r, vec3( 0.0 ) );
}
void main() {
	vec4 albedo = texture2D( map, vUv );
	#ifdef USE_CARDS
	// vColor.a (game-pack chars): 1 hair and 0.66 brows, baked grey and tinted here (the texture over its mean, the
	// studio's card tint 0.214, x the colour); 0.33 brows and 0 lashes with their colour baked in. The brows no darker than 0.04 (a dark blotch at their inner ends).
	if ( albedo.a < ( vColor.a > 0.9 ? HAIR_CUT : FINE_CUT ) ) discard;
	float pale = smoothstep( 0.15, 0.75, dot( tint, vec3( 0.2126, 0.7152, 0.0722 ) ) );
	vec3 strand = tint * pow( max( albedo.r, vColor.a > 0.9 ? 0.002 : 0.04 ) / 0.214, mix( HAIR_CONTRAST.x, HAIR_CONTRAST.y, pale ) );
	albedo.rgb = vColor.rgb * ( vColor.a > 0.5 ? strand : albedo.rgb );
	#else
	albedo.rgb *= tint;
	#endif
	#ifdef USE_MASK
	// The skin: saturation and warmth (SKIN_SATURATION, SKIN_WARM).
	albedo.rgb = max( mix( vec3( dot( albedo.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), albedo.rgb, skinSat ), 0.0 ) * skinWarm;
	#endif
	vec3 n = normalize( vNormalW );
	if ( !gl_FrontFacing ) n = -n;
	float ndl = max( 0.0, ( dot( n, keyDir ) + wrap ) / ( 1.0 + wrap ) );
	vec3 v = normalize( cameraPosition - vPosW );
	// A film's fill from the camera's side: faces stay readable in every shot (the films light the faces they frame).
	vec3 light = shIrradiance( n ) + keyColor * ( ndl + fill * max( 0.0, dot( n, v ) ) );
	vec3 h = normalize( keyDir + v );
	float s = pow( max( dot( n, h ), 0.0 ), 48.0 ) * spec;
	vec3 col = albedo.rgb * light * RECIPROCAL_PI + keyColor * s * RECIPROCAL_PI;
	gl_FragColor = vec4( col * exposure, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

export type CharKind = 'skin' | 'cards' | 'cloth';

/** A character part's material (skin, cards or cloth); every character shares the three programs. */
export function charMaterial(kind: CharKind, map: Texture | null, opts: { mask?: Texture; tint?: Color; pull?: number; layer?: number; skinSat?: number; flesh?: FleshUniforms } = {}): ShaderMaterial {
  const defines: Record<string, string> = {};
  if (kind === 'skin') defines.USE_MASK = '';
  if (kind === 'cards') {
    defines.USE_CARDS = '';
    defines.HAIR_CONTRAST = `vec2( ${HAIR_CONTRAST.map((v) => v.toFixed(3)).join(', ')} )`;
    defines.HAIR_CUT = HAIR_CUT.toFixed(3);
    defines.FINE_CUT = FINE_CUT.toFixed(3);
  }
  const m = new ShaderMaterial({
    name: kind,
    defines,
    uniforms: {
      map: { value: map ?? WHITE }, tint: { value: opts.tint?.clone() ?? new Color(1, 1, 1) },
      sh: LIGHT.sh, keyDir: LIGHT.keyDir, keyColor: LIGHT.keyColor, exposure: LIGHT.exposure,
      pull: { value: opts.pull ?? 0 }, layer: { value: opts.layer ?? 0 },
      spec: { value: kind === 'skin' ? 0.15 : kind === 'cards' ? 0.1 : 0.06 }, wrap: { value: kind === 'skin' ? 0.35 : 0.2 }, fill: LIGHT.fill,
      skinSat: { value: opts.skinSat ?? SKIN_SATURATION }, skinWarm: { value: SKIN_WARM },
      ...(kind === 'cards' ? {} : (opts.flesh ?? fleshUniforms())),
      ...(kind === 'skin' ? { maskTex: { value: opts.mask ?? emptyMask() } } : {}),
    },
    vertexShader: CHAR_VERTEX,
    fragmentShader: CHAR_FRAGMENT,
  });
  if (kind === 'cards') m.side = 2;
  return m;
}

/** The bodies' mask cells (the women's go to 1283: E3B, the cells past 1024 were never hidden and their skin came
 * through the shorts and the tops). */
const MASK_CELLS = 2048;

/** A mask texture with these cells hidden (1024 cells a row, as the studio's body mask). */
export function maskTexture(hidden: readonly number[], cells = MASK_CELLS): DataTexture {
  const width = 1024;
  const height = Math.max(1, Math.ceil(cells / width));
  const data = new Uint8Array(width * height);
  for (const c of hidden) if (c > 0 && c < data.length) data[c] = 255;
  const t = new DataTexture(data, width, height, RedFormat, UnsignedByteType);
  t.needsUpdate = true;
  return t;
}

let empty: DataTexture | null = null;
function emptyMask(): DataTexture {
  empty ??= maskTexture([]);
  return empty;
}

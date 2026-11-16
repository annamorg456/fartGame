// Skin creases and pressure marks (FLESH2, SPEC §39.4), a patch on top of the SKIN1 skin shader.
// - Creases: characters/<sex>/wrinkles.webp (asset-pipeline/blender/wrinkle_maps.py, self-generated from the mesh at
//   bent poses, glTF UV layout): RG = tangent-space wrinkle normal (x along +u, y along +v), B = crease zone (id × 16 + 8,
//   read unfiltered), A = fold depth (crease zones) or mask (flattening zones). Each zone's weight comes from the joint
//   angles every frame (creaseWeights); the wrinkle normal is scaled by it and its valleys deepen the SKIN1 cavity. The
//   glute folds work the other way: sitting flattens them (less cavity).
// - Pressure marks: up to 4 world spheres (pressure.ts marks carried to world by their bones): pale while pressed,
//   pink after release.
// Uniform writes only; the one recompile is when the wrinkle map arrives. No React.
import { type MeshStandardMaterial, NoColorSpace, type Texture, Vector4 } from 'three';
import { loadImageTexture } from '../../assets/imageDecode.ts';
import { trackLoad } from '../../assets/loadTracker.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { Sex } from '../body/params.ts';
import type { JointAngles } from '../softTissue/flex.ts';
import { MAX_MARKS } from '../softTissue/pressure.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

/** Crease zones (ids as in asset-pipeline/config/wrinkles.json; 0 = none). */
export const CREASE_ZONES = [
  'none', 'elbow_l', 'elbow_r', 'knee_l', 'knee_r', 'hip_l', 'hip_r', 'belly', 'armpit_l', 'armpit_r', 'neck_l', 'neck_r',
  'lowerback', 'glutefold_l', 'glutefold_r',
] as const;
export type CreaseZone = (typeof CREASE_ZONES)[number];
export const CREASE_SLOTS = 16;
/** Zones from this id on flatten (less cavity) instead of creasing. */
const FLATTEN_FROM = CREASE_ZONES.indexOf('glutefold_l');

const DEG = Math.PI / 180;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Weight (0–1) of every crease zone for a pose; `arch` is the BODY2 back arch posture (−1 … 1). Pure. */
export function creaseWeights(a: JointAngles, arch = 0, out: Float32Array<ArrayBufferLike> = new Float32Array(CREASE_SLOTS)): Float32Array<ArrayBufferLike> {
  out.fill(0);
  const set = (zone: CreaseZone, w: number): void => {
    out[CREASE_ZONES.indexOf(zone)] = Math.min(1, Math.max(0, w));
  };
  ([['l', 0], ['r', 1]] as const).forEach(([side, i]) => {
    set(`elbow_${side}`, smoothstep(55 * DEG, 140 * DEG, a.elbow[i]));
    set(`knee_${side}`, smoothstep(45 * DEG, 135 * DEG, a.knee[i]));
    set(`hip_${side}`, smoothstep(40 * DEG, 105 * DEG, a.hipFlex[i]));
    // The armpit folds when the arm comes down to the side (rest is about 45° out) or forward and in.
    set(`armpit_${side}`, Math.max(1 - smoothstep(10 * DEG, 38 * DEG, a.armRaise[i]), smoothstep(10 * DEG, 50 * DEG, a.armAcross[i]) * 0.7));
    set(`glutefold_${side}`, smoothstep(35 * DEG, 95 * DEG, a.hipFlex[i]));
  });
  const sit = Math.min(smoothstep(60 * DEG, 100 * DEG, a.hipFlex[0]), smoothstep(60 * DEG, 100 * DEG, a.hipFlex[1]));
  set('belly', Math.max(sit * 0.75, smoothstep(10 * DEG, 45 * DEG, a.spineFlex)));
  set('neck_l', smoothstep(15 * DEG, 70 * DEG, a.neckYaw));
  set('neck_r', smoothstep(15 * DEG, 70 * DEG, -a.neckYaw));
  set('lowerback', Math.max(smoothstep(5 * DEG, 30 * DEG, -a.spineFlex), 0.5 * Math.max(0, arch)));
  return out;
}

const uniform = <T>(value: T): { value: T } => ({ value });

export interface LivingShading {
  [key: string]: { value: unknown };
  ssWrinkles: { value: Texture | null };
  ssHasWrinkles: { value: number };
  ssWrinkleSize: { value: number };
  ssCrease: { value: Float32Array };
  ssPressA: { value: Vector4[] };
  ssPressB: { value: Vector4[] };
  ssPressCount: { value: number };
}

export function createLivingShading(): LivingShading {
  return {
    ssWrinkles: uniform<Texture | null>(null), ssHasWrinkles: uniform(0), ssWrinkleSize: uniform(1024),
    ssCrease: uniform(new Float32Array(CREASE_SLOTS)),
    ssPressA: uniform(Array.from({ length: MAX_MARKS }, () => new Vector4())),
    ssPressB: uniform(Array.from({ length: MAX_MARKS }, () => new Vector4())),
    ssPressCount: uniform(0),
  };
}

const HEADER = /* glsl */ `
uniform sampler2D ssWrinkles;
uniform float ssHasWrinkles;
uniform float ssWrinkleSize;
uniform float ssCrease[ ${CREASE_SLOTS} ];
uniform vec4 ssPressA[ ${MAX_MARKS} ];
uniform vec4 ssPressB[ ${MAX_MARKS} ];
uniform float ssPressCount;
mat3 ssTangentFrame( vec3 eye, vec3 n, vec2 uv ) {
	vec3 q0 = dFdx( eye );
	vec3 q1 = dFdy( eye );
	vec2 st0 = dFdx( uv );
	vec2 st1 = dFdy( uv );
	vec3 q1perp = cross( q1, n );
	vec3 q0perp = cross( n, q0 );
	vec3 T = q1perp * st0.x + q0perp * st1.x;
	vec3 B = q1perp * st0.y + q0perp * st1.y;
	float det = max( dot( T, T ), dot( B, B ) );
	float scale = det == 0.0 ? 0.0 : inversesqrt( det );
	return mat3( T * scale, B * scale, n );
}
`;

const CREASE_NORMAL = /* glsl */ `
#ifdef USE_MAP
	if ( ssHasWrinkles > 0.5 ) {
		ivec2 ssWt = clamp( ivec2( vMapUv * ssWrinkleSize ), ivec2( 0 ), ivec2( int( ssWrinkleSize ) - 1 ) );
		int ssZone = int( texelFetch( ssWrinkles, ssWt, 0 ).b * 255.0 / 16.0 );
		float ssCw = ssZone > 0 && ssZone < ${CREASE_SLOTS} ? ssCrease[ ssZone ] : 0.0;
		if ( ssCw > 0.002 ) {
			vec4 ssWr = texture2D( ssWrinkles, vMapUv );
			if ( ssZone >= ${FLATTEN_FROM} ) {
				ssMapsS.g = mix( ssMapsS.g, 1.0, 0.75 * ssCw * ssWr.a );
			} else {
				vec2 ssNxy = ( ssWr.rg * 2.0 - 1.0 ) * ssCw * ssDetailFade( vMapUv * ( ssWrinkleSize / max( ssDetailRes, 1.0 ) ) * 0.25 );
				mat3 ssTbn = ssTangentFrame( - vViewPosition, normal, vMapUv );
				normal = normalize( ssTbn * vec3( ssNxy, 1.0 ) );
				ssMapsS.g *= 1.0 - 0.4 * ssCw * ssWr.a;
			}
		}
	}
#endif
`;

const PRESSURE_COLOR = /* glsl */ `
	{
		float ssPale = 0.0;
		float ssPink = 0.0;
		for ( int i = 0; i < ${MAX_MARKS}; i ++ ) {
			if ( float( i ) >= ssPressCount ) break;
			float d = length( vSsWorld - ssPressA[ i ].xyz );
			float f = 1.0 - smoothstep( ssPressA[ i ].w * 0.3, ssPressA[ i ].w, d );
			ssPale = max( ssPale, f * ssPressB[ i ].x );
			ssPink = max( ssPink, f * ssPressB[ i ].y );
		}
		if ( ssPale + ssPink > 0.0 && ssLegacy < 0.5 ) {
			float ssLum = dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) );
			diffuseColor.rgb = mix( diffuseColor.rgb, vec3( ssLum ) * 1.08, 0.38 * clamp( ssPale, 0.0, 1.0 ) );
			diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.0, 0.7, 0.68 ), 0.42 * clamp( ssPink, 0.0, 1.0 ) );
		}
	}
`;

/** Adds creases and pressure marks to a skin material (after patchSkin: it uses the SKIN1 globals). */
export function patchSkinLiving(material: MeshStandardMaterial, shading: LivingShading): void {
  addShaderPatch(material, 'ss-skin-living', (shader) => {
    Object.assign(shader.uniforms, shading);
    let fs = `${HEADER}\n${shader.fragmentShader}`;
    fs = replaceOnce(fs, '#include <clearcoat_normal_fragment_begin>', `${CREASE_NORMAL}\n#include <clearcoat_normal_fragment_begin>`, 'skin creases');
    fs = replaceOnce(fs, '#include <alphamap_fragment>', `${PRESSURE_COLOR}\n#include <alphamap_fragment>`, 'skin pressure marks');
    shader.fragmentShader = fs;
  });
}

const cache = new Map<string, Promise<Texture | null>>();

/** The crease map of a body (null when the `wrinkles` stage has not run for it). */
export function loadWrinkles(source: BodyAssetSource, sex: Sex): Promise<Texture | null> {
  const entry = source.get(`body.${sex}`);
  if (!entry?.files['skin.wrinkles']) return Promise.resolve(null);
  const url = source.url(entry, 'skin.wrinkles');
  let pending = cache.get(url);
  if (!pending) {
    // PERF10: tracked, so renders wait for the crease map. PERF11: decoded off the main thread.
    pending = trackLoad(loadImageTexture(url, false)).then((texture) => {
      texture.flipY = false;
      texture.colorSpace = NoColorSpace;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      return texture;
    }, (error: unknown) => {
      console.warn(`Wrinkle map for the ${sex} body could not load`, error);
      return null;
    });
    cache.set(url, pending);
  }
  return pending;
}

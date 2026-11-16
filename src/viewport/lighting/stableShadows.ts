// Stable soft shadows (SPEC §34.7). three r186's PCF filter takes 5 taps on a Vogel disk rotated per pixel by
// interleaved gradient noise, which only looks smooth once temporal AA averages it. The app has no TAA (every frame
// must render on its own, §27), and the light entities blur widely (radius 1 + size × 20 texels, §34.2), so soft
// shadows showed as grainy pixel patterns that crawled over moving characters. This replaces the per-pixel rotation
// by one fixed pattern and scales the tap count with the filter area (8–32 taps): penumbras are smooth and identical
// from frame to frame. It patches THREE.ShaderChunk once, before any material compiles (importing this module is
// enough; the viewport and the thumbnail renderer import it).
// PERF2 (SPEC §45.2): the light loop also skips the shadow lookup of a light whose shadow intensity is 0 (the stable
// allocation's lights outside the budget keep a map but show no shadow). three returns mix( 1.0, shadow, 0.0 ) = 1.0
// there after all its taps; the skip returns the same 1.0 without them, so pixels do not change.
import { ShaderChunk } from 'three';

const MARKER = '// Scene Studio: stable soft shadows';
/** The noisy 5-tap block of each PCF function: from the IGN rotation to the averaged sum. */
const NOISY_BLOCK = /float phi = interleavedGradientNoise\( gl_FragCoord\.xy \) \* PI2;[\s\S]*?\) \* 0\.2;/g;
const TAPS = 'int taps = int( clamp( floor( shadowRadius * shadowRadius * 0.75 ) + 8.0, 8.0, 32.0 ) );';

const SPOT_BLOCK = `${MARKER}: a fixed Vogel disk, more taps for wider filters.
				${TAPS}
				float sum = 0.0;
				for ( int i = 0; i < 32; i ++ ) {
					if ( i >= taps ) break;
					sum += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, taps, 0.0 ) * radius, shadowCoord.z ) );
				}
				shadow = sum / float( taps );`;

const POINT_BLOCK = `${MARKER}: a fixed Vogel disk in the face's tangent plane, more taps for wider filters.
			${TAPS}
			float sum = 0.0;
			for ( int i = 0; i < 32; i ++ ) {
				if ( i >= taps ) break;
				vec2 s = vogelDiskSample( i, taps, 0.0 );
				sum += texture( shadowMap, vec4( bd3D + ( tangent * s.x + bitangent * s.y ) * texelSize, dp ) );
			}
			shadow = sum / float( taps );`;

/** The chunk with both PCF filters replaced; the input unchanged if already patched; null if three's code changed. */
export function patchShadowChunk(source: string): string | null {
  if (source.includes(MARKER)) return source;
  const [spot, point, extra] = source.match(NOISY_BLOCK) ?? [];
  if (!spot?.includes('vec3( shadowCoord.xy') || !point?.includes('vec4( bd3D') || extra !== undefined) return null;
  let index = 0;
  return source.replace(NOISY_BLOCK, () => (index++ === 0 ? SPOT_BLOCK : POINT_BLOCK));
}

/** Patches three's shadow chunk in place. False (with a warning) if this three version's code is not recognized. */
export function installStableShadows(): boolean {
  const patched = patchShadowChunk(ShaderChunk.shadowmap_pars_fragment);
  if (patched === null) {
    console.warn('Stable shadows: unrecognized three.js shadow code, keeping the default filter');
    return false;
  }
  ShaderChunk.shadowmap_pars_fragment = patched;
  return true;
}

const SKIP_MARKER = '/* Scene Studio: no shadow taps at shadow intensity 0 */';

/** The shadow calls of the light loop, each with the struct that holds its light's shadow intensity. */
const SHADOW_CALLS: ReadonlyArray<[call: string, struct: string]> = [
  ['getPointShadow( pointShadowMap[ i ]', 'pointLightShadow'],
  ['getShadow( spotShadowMap[ i ]', 'spotLightShadow'],
  ['getShadow( directionalShadowMap[ i ]', 'directionalLightShadow'],
  ['getSunShadow( sunShadowMap[ i ]', 'sunLightShadow'],
];

/** The light loop with the zero-intensity skip; the input unchanged if already patched; null if three's code changed. */
export function patchLightLoop(source: string): string | null {
  if (source.includes(SKIP_MARKER)) return source;
  let out = source;
  for (const [call, struct] of SHADOW_CALLS) {
    const from = `( directLight.visible && receiveShadow ) ? ${call}`;
    if (!out.includes(from)) return null;
    out = out.split(from).join(`( directLight.visible && receiveShadow && ${struct}.shadowIntensity > 0.0 ) ${SKIP_MARKER} ? ${call}`);
  }
  return out;
}

/** Patches three's light loop in place. False (with a warning) if this three version's code is not recognized. */
export function installShadowSkip(): boolean {
  const patched = patchLightLoop(ShaderChunk.lights_fragment_begin);
  if (patched === null) {
    console.warn('Shadow skip: unrecognized three.js light loop, keeping the default');
    return false;
  }
  ShaderChunk.lights_fragment_begin = patched;
  return true;
}

installStableShadows();
installShadowSkip();

// Fabric detail on garments (CLOTH1, SPEC §40.2): a tiling weave normal + roughness map per fabric preset at real-world
// scale (the pipeline's `fabric-maps` stage), stitching and band shading from the per-vertex hem coordinates
// (`_hemd` distance to the hem or seam, `_hems` arc length along it, `_hemw` band width: > 0 band, 0 plain hem,
// < 0 sewn seam) and the baked vertex ambient occlusion (`_ao`). Everything fades out by screen-space footprint
// (fwidth), so far garments show plain fabric instead of shimmering detail (SPEC §34.7: no per-pixel noise, the
// detail is mipmapped textures and deterministic stitch rows). The AO only darkens the indirect light.
// CLOTH2 (SPEC §40.6): `_inner` marks the fabric's inside (1 = the inner surface turned in at openings, 0 = the outer
// fabric, −1 = pieces whose back faces are not an inside, e.g. swim strings); the inside and the back faces of the
// outer fabric are darker and desaturated, and the rolled edge between them (0.5) catches a thin highlight.
// CLOTH3 (SPEC §40.6): denim wear (lighter next to hems and sewn seams), rib relief across hem bands (rib cuffs,
// collars and waistbands of knits), and the overlap shadow of a garment worn over this one (a map in this garment's
// UVs, contactShadow.ts) darkening the diffuse light and the indirect specular.
import type { BufferGeometry, Material, Texture } from 'three';
import { CLOTH3_OFF } from './foldShader.ts';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';

export interface WeaveTextures {
  normal: Texture;
  roughness: Texture;
  /** Tile width in metres. */
  tileM: number;
}

/** Loads the weave maps of a fabric (null when the weave is not installed). */
export type WeaveLoader = (weave: string) => Promise<WeaveTextures | null>;

export interface FabricDetailUniforms {
  ssWeaveNormal: { value: Texture | null };
  ssWeaveRough: { value: Texture | null };
  ssWeaveOn: { value: number };
  ssWeaveRepeat: { value: number };
  ssWeaveStrength: { value: number };
  ssAoStrength: { value: number };
  /** CLOTH3: denim wear next to hems and seams (0–0.3) and rib relief in hem bands (0 = none). */
  ssWear: { value: number };
  ssRib: { value: number };
  /** CLOTH3: the overlap shadow of the garments worn over this one (0–1 darkening in this garment's UVs). */
  ssOverlapMap: { value: Texture | null };
  ssOverlapOn: { value: number };
}

/** Which per-vertex fabric attributes the geometry carries (they decide the shader variant). */
export interface FabricAttributes {
  hem: boolean;
  ao: boolean;
  /** CLOTH2: the `_inner` attribute (inside shading). */
  inner?: boolean;
}

/** Which fabric attributes a garment geometry carries. */
export const fabricAttributesOf = (geometry: BufferGeometry): FabricAttributes => ({
  hem: geometry.getAttribute('_hemd') !== undefined, ao: geometry.getAttribute('_ao') !== undefined,
  inner: geometry.getAttribute('_inner') !== undefined,
});

/** Inside of the fabric: brightness factor and how much of the colour's saturation is kept (CLOTH2). */
export const INSIDE_SHADE = { value: 0.62, saturation: 0.6, edge: 0.12 } as const;

/** The inside shading as plain math (mirrors the GLSL; unit-tested): `inner` is the interpolated `_inner`. */
export function insideShade(rgb: readonly [number, number, number], inner: number, frontFacing: boolean): [number, number, number] {
  const x = Math.min(1, Math.max(0, inner));
  let inside = inner >= 0.55 ? Math.min(1, (inner - 0.55) / 0.4) : 0;
  inside = inside * inside * (3 - 2 * inside);
  if (inner > -0.5 && !frontFacing) inside = 1;
  const edge = inner > -0.5 ? 4 * x * (1 - x) : 0;
  const l = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return rgb.map((c) => {
    const darker = (l + (c - l) * INSIDE_SHADE.saturation) * INSIDE_SHADE.value;
    return (c + (darker - c) * inside) * (1 + INSIDE_SHADE.edge * edge);
  }) as [number, number, number];
}

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** Weave texels per tile (the maps are 512²): the fade works in texels per pixel. */
const WEAVE_TEXELS = 512;

export const fabricUniforms = (): FabricDetailUniforms => ({
  ssWeaveNormal: { value: null }, ssWeaveRough: { value: null }, ssWeaveOn: { value: 0 }, ssWeaveRepeat: { value: 1 },
  ssWeaveStrength: { value: 1 }, ssAoStrength: { value: 1 }, ssWear: { value: 0 }, ssRib: { value: 0 },
  ssOverlapMap: { value: null }, ssOverlapOn: { value: 0 },
});

/** Rib period across a hem band (m) and the rib height at ssRib 1 (m). */
export const RIB_PERIOD = 0.004;
export const RIB_HEIGHT = 0.0004;

/** UV repeat of a weave tile of `tileM` metres on a garment with `uvDensity` UV units per metre. */
export function weaveRepeat(tileM: number, uvDensity: number): number {
  return 1 / (Math.max(1e-4, tileM) * Math.max(1e-3, uvDensity));
}

const FRAGMENT_HEAD = `uniform sampler2D ssWeaveNormal;
uniform sampler2D ssWeaveRough;
uniform float ssWeaveOn;
uniform float ssWeaveRepeat;
uniform float ssWeaveStrength;
uniform float ssAoStrength;
uniform float ssWear;
uniform float ssRib;
uniform sampler2D ssOverlapMap;
uniform float ssOverlapOn;
#ifndef SS_CLOTH3_OFF_DECL
#define SS_CLOTH3_OFF_DECL
uniform float ssCloth3Off;
#endif
varying vec2 vSsFabUv;
#ifdef SS_HEM
varying vec3 vSsHem;
#endif
#ifdef SS_AO
varying float vSsAo;
#endif
#ifdef SS_INNER
varying float vSsInner;
#endif
vec2 ssWeaveUv() { return vSsFabUv * ssWeaveRepeat; }
float ssWeaveFade( vec2 uv ) {
	vec2 w = fwidth( uv ) * ${WEAVE_TEXELS.toFixed(1)};
	return ssWeaveOn * ssWeaveStrength * ( 1.0 - smoothstep( 3.0, 12.0, max( w.x, w.y ) ) );
}
mat3 ssCotangentFrame( vec3 N, vec3 p, vec2 uv ) {
	vec3 dp1 = dFdx( p ), dp2 = dFdy( p );
	vec2 duv1 = dFdx( uv ), duv2 = dFdy( uv );
	vec3 dp2perp = cross( dp2, N ), dp1perp = cross( N, dp1 );
	vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
	vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
	float invmax = inversesqrt( max( max( dot( T, T ), dot( B, B ) ), 1e-20 ) );
	return mat3( T * invmax, B * invmax, N );
}
// A height bump on the normal (screen-space derivatives of h; call from uniform control flow).
vec3 ssBumpNormal( vec3 n, float h, float faceDir, vec3 p ) {
	vec3 sx = dFdx( p );
	vec3 sy = dFdy( p );
	vec3 r1 = cross( sy, n );
	vec3 r2 = cross( n, sx );
	float det = dot( sx, r1 ) * faceDir;
	vec3 grad = sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 );
	// ANIME1: a surface seen edge-on (det and grad 0, e.g. thin glasses arms) keeps n: normalize(0) is NaN, and one NaN
	// pixel spreads through bloom over the whole frame (SPEC §34.7: HDR values stay finite).
	vec3 nb = abs( det ) * n - grad;
	return dot( nb, nb ) > 1e-30 ? normalize( nb ) : n;
}
vec3 ssSafeNormal( vec3 v, vec3 fallback ) {
	return dot( v, v ) > 1e-30 ? normalize( v ) : fallback;
}
float ssStitchRow( float d, float row, float fw ) {
	return 1.0 - smoothstep( 0.00025, 0.00025 + fw, abs( d - row ) );
}
`;

const HEM_SHADING = `
#ifdef SS_HEM
	{
		float hd = vSsHem.x, hs = vSsHem.y, hw = vSsHem.z;
		float fw = max( fwidth( hd ), 1e-6 );
		float vis = 1.0 - smoothstep( 0.0004, 0.0009, fw );
		float period = fract( hs / 0.0032 );
		float dash = smoothstep( 0.12, 0.22, period ) * ( 1.0 - smoothstep( 0.68, 0.78, period ) );
		float stitch = 0.0, crease = 0.0, band = 0.0;
		if ( hw > 0.0005 ) {
			stitch = max( ssStitchRow( hd, 0.0022, fw ), ssStitchRow( hd, hw - 0.0018, fw ) );
			crease = 1.0 - smoothstep( 0.0, 0.0012, abs( hd - hw ) );
			band = 1.0 - smoothstep( hw - 0.0005, hw + 0.0005, hd );
		} else if ( hw < -0.0005 ) {
			stitch = ssStitchRow( hd, - hw, fw );
			crease = 1.0 - smoothstep( 0.0, 0.0008, hd );
		} else {
			stitch = ssStitchRow( hd, 0.006, fw );
			crease = 1.0 - smoothstep( 0.0, 0.0012, abs( hd - 0.009 ) );
		}
		diffuseColor.rgb *= 1.0 - ( 0.12 * crease + 0.04 * band ) * vis;
		// CLOTH3: denim wear, lighter next to hems (1.6 cm) and along sewn seams (5 mm).
		float worn = hw < - 0.0005 ? 1.0 - smoothstep( 0.001, 0.005, hd ) : 1.0 - smoothstep( 0.003, 0.016, hd );
		diffuseColor.rgb = mix( diffuseColor.rgb, min( diffuseColor.rgb * 1.3 + 0.04, vec3( 1.0 ) ), clamp( ssWear * ( 1.0 - ssCloth3Off ) * 1.4 * worn, 0.0, 0.45 ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, min( diffuseColor.rgb * 1.35 + 0.035, vec3( 1.0 ) ), 0.55 * stitch * dash * vis );
	}
#endif`;

const INSIDE_SHADING = `
#ifdef SS_INNER
	{
		float vi = vSsInner;
		float x = clamp( vi, 0.0, 1.0 );
		float inside = smoothstep( 0.55, 0.95, vi );
		if ( vi > - 0.5 && ! gl_FrontFacing ) inside = 1.0;
		float edge = vi > - 0.5 ? 4.0 * x * ( 1.0 - x ) : 0.0;
		vec3 c = diffuseColor.rgb;
		float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
		vec3 darker = mix( vec3( l ), c, ${INSIDE_SHADE.saturation.toFixed(2)} ) * ${INSIDE_SHADE.value.toFixed(2)};
		diffuseColor.rgb = mix( c, darker, inside ) * ( 1.0 + ${INSIDE_SHADE.edge.toFixed(2)} * edge );
	}
#endif`;

/**
 * Adds the fabric detail to a garment material (idempotent per variant). The material keeps its own normal map; the
 * weave perturbs the result. Call `setWeave` (or set the uniforms) when the weave maps arrive.
 */
export function patchFabricDetail(material: Material, uniforms: FabricDetailUniforms, attributes: FabricAttributes): void {
  const variant = `${attributes.hem ? 'h' : ''}${attributes.ao ? 'a' : ''}${attributes.inner ? 'i' : ''}`;
  addShaderPatch(material, `ss-fabric-${variant}`, (shader) => {
    Object.assign(shader.uniforms, uniforms, { ssCloth3Off: CLOTH3_OFF });
    const defines = `${attributes.hem ? '#define SS_HEM\n' : ''}${attributes.ao ? '#define SS_AO\n' : ''}${attributes.inner ? '#define SS_INNER\n' : ''}`;
    const attributesGlsl = `${attributes.hem ? 'attribute float _hemd;\nattribute float _hems;\nattribute float _hemw;\nvarying vec3 vSsHem;\n' : ''}`
      + `${attributes.ao ? 'attribute float _ao;\nvarying float vSsAo;\n' : ''}`
      + `${attributes.inner ? 'attribute float _inner;\nvarying float vSsInner;\n' : ''}varying vec2 vSsFabUv;\n`;
    shader.vertexShader = defines + attributesGlsl + replaceOnce(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
	vSsFabUv = uv;
#ifdef SS_HEM
	vSsHem = vec3( _hemd, _hems, _hemw );
#endif
#ifdef SS_AO
	vSsAo = _ao;
#endif
#ifdef SS_INNER
	vSsInner = _inner;
#endif`, 'fabric varyings');
    let fs = defines + FRAGMENT_HEAD + shader.fragmentShader;
    fs = replaceOnce(fs, '#include <map_fragment>', `#include <map_fragment>${HEM_SHADING}`, 'fabric hems');
    // CLOTH2: after the look (it tints at map_fragment), so the inside desaturates the final fabric colour.
    if (attributes.inner) fs = replaceOnce(fs, '#include <color_fragment>', `#include <color_fragment>${INSIDE_SHADING}`, 'fabric inside');
    fs = replaceOnce(fs, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
	{
		vec2 wuv = ssWeaveUv();
		float wf = ssWeaveFade( wuv );
		if ( wf > 0.001 ) roughnessFactor = clamp( roughnessFactor * mix( 1.0, texture2D( ssWeaveRough, wuv ).r * 2.0, wf ), 0.04, 1.0 );
	}`, 'fabric roughness');
    fs = replaceOnce(fs, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef SS_HEM
	{
		// CLOTH3: ribs across hem bands (lines of constant arc length), faded by footprint.
		float inBand = vSsHem.z > 0.0005 ? 1.0 - smoothstep( vSsHem.z - 0.0008, vSsHem.z, vSsHem.x ) : 0.0;
		float ribVis = 1.0 - smoothstep( ${f(RIB_PERIOD * 0.2)}, ${f(RIB_PERIOD * 0.45)}, fwidth( vSsHem.y ) );
		float ribH = ${f(RIB_HEIGHT)} * ssRib * inBand * ribVis * sin( 6.2831853 * vSsHem.y / ${f(RIB_PERIOD)} );
		if ( ssRib > 0.0 && ssCloth3Off < 0.5 ) normal = ssBumpNormal( normal, ribH, faceDirection, - vViewPosition );
	}
#endif
	{
		vec2 wuv = ssWeaveUv();
		float wf = ssWeaveFade( wuv );
		if ( wf > 0.001 ) {
			vec3 wn = texture2D( ssWeaveNormal, wuv ).xyz * 2.0 - 1.0;
			wn.xy *= wf;
			normal = ssSafeNormal( ssCotangentFrame( normal, - vViewPosition, wuv ) * wn, normal );
		}
	}`, 'fabric normal');
    fs = replaceOnce(fs, '#include <aomap_fragment>', `#include <aomap_fragment>
#ifdef SS_AO
	{
		float ssAo = mix( 1.0, clamp( vSsAo, 0.0, 1.0 ), ssAoStrength );
		reflectedLight.indirectDiffuse *= ssAo;
		reflectedLight.indirectSpecular *= ssAo;
	}
#endif
	if ( ssOverlapOn > 0.5 && ssCloth3Off < 0.5 ) {
		float ssOv = clamp( texture2D( ssOverlapMap, vSsFabUv ).r, 0.0, 0.85 );
		reflectedLight.directDiffuse *= 1.0 - 0.6 * ssOv;
		reflectedLight.indirectDiffuse *= 1.0 - ssOv;
		reflectedLight.indirectSpecular *= 1.0 - 0.8 * ssOv;
	}`, 'fabric ao');
    shader.fragmentShader = fs;
  });
}

/** Points the uniforms at loaded weave maps. */
export function setWeave(uniforms: FabricDetailUniforms, weave: WeaveTextures, uvDensity: number, strength = 1): void {
  uniforms.ssWeaveNormal.value = weave.normal;
  uniforms.ssWeaveRough.value = weave.roughness;
  uniforms.ssWeaveRepeat.value = weaveRepeat(weave.tileM, uvDensity);
  uniforms.ssWeaveStrength.value = strength;
  uniforms.ssWeaveOn.value = 1;
}

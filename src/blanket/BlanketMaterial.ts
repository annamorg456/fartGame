// Blanket material (SPEC §28.1 item 5, §9.3, BL1): bed linen on the deformed grid. The linen textures (plain, ticking
// stripes, gingham on the ambientCG Fabric062 relief, texture kind `linen`) tile in meters: the grid's UVs are cloth
// meters. Double-sided (the folded flap shows the underside), a little sheen for fabric, and the normal map's strength
// follows the wrinkle amount. three.js only, no React.
// BLQ2 (§44.2): fabric presets (fabrics.ts) set roughness, sheen and the quilting: a quilted duvet's cells puff out
// between stitch lines (a small vertex offset along the normal) and the stitches are grooves in the normals and darker
// in the diffuse only, from the cloth-meter UVs (no textures, no noise). Fold occlusion comes in as vertex colors
// (blanketMesh.ts, from the cloth's curvature), which only darken the diffuse.
// ANIME2 (SPEC §46.2): the quilt goes through addShaderPatch like every other patch, as two patches with roles: the
// puff (vertex) and the stitches (albedo, with their grooves); the shader text is the same as the former raw
// onBeforeCompile (same replacements in the same order), so Standard is unchanged.
// §49.2 (follow-up #45): the cutaway (cutaway.ts) is a third patch, `ss-blanket-cut` with the 'cull' role (style
// variants and outline hulls keep it): fragments past the bed-space cut plane are discarded while its flag uniform is
// on; off (cutaway 0, the default) the test is skipped, an exact identity. The top sheet shares the uniforms, and
// depth / distance materials with the same patch keep the cut part from casting shadows while the cut is on.
import { Color, DoubleSide, type Material, MeshDepthMaterial, MeshDistanceMaterial, MeshPhysicalMaterial, RGBADepthPacking, Vector4 } from 'three';
import { addShaderPatch, replaceOnce } from '../character/materials/shaderPatch.ts';
import type { CutPlane } from './cutaway.ts';
import type { SurfaceTextures } from '../assets/textureCache.ts';
import type { FabricLook } from './fabrics.ts';
import { DEFAULT_BLANKET_COLOR } from './model.ts';

interface QuiltUniforms {
  ssQuiltCell: { value: number };
  ssQuiltPuff: { value: number };
  ssQuiltStitch: { value: number };
}

const VERTEX_PARS = /* glsl */ `
uniform float ssQuiltCell;
uniform float ssQuiltPuff;
float ssQuiltHeight( vec2 uv ) {
  vec2 s = sin( 3.14159265 * fract( uv / ssQuiltCell ) );
  return sqrt( max( 0.0, s.x * s.y ) );
}
`;

const VERTEX_BEGIN = /* glsl */ `
#include <begin_vertex>
transformed += objectNormal * ssQuiltPuff * ssQuiltHeight( uv );
`;

const FRAGMENT_PARS = /* glsl */ `
uniform float ssQuiltCell;
uniform float ssQuiltPuff;
uniform float ssQuiltStitch;
// Stitch grooves: a narrow dip at the cell lines (meters from the nearest line, groove half-width 6 mm).
float ssStitch( vec2 uv ) {
  vec2 f = fract( uv / ssQuiltCell );
  vec2 d = min( f, 1.0 - f ) * ssQuiltCell;
  float m = min( d.x, d.y );
  return exp( - m * m / ( 2.0 * 0.006 * 0.006 ) );
}
`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb *= 1.0 - 0.3 * ssQuiltStitch * ssStitch( vUv );
`;

const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
if ( ssQuiltStitch > 0.0 || ssQuiltPuff > 0.0 ) {
  // Gradient of the quilt height in cloth meters: the puffed cells plus the stitch grooves (3 mm deep).
  vec2 q = fract( vUv / ssQuiltCell );
  vec2 s = sin( 3.14159265 * q );
  vec2 c = cos( 3.14159265 * q ) * ( 3.14159265 / ssQuiltCell );
  float h = sqrt( max( 1e-4, s.x * s.y ) );
  vec2 dh = ssQuiltPuff * 0.5 / h * vec2( c.x * s.y, s.x * c.y );
  vec2 dq = min( q, 1.0 - q ) * ssQuiltCell;
  vec2 sgn = vec2( q.x < 0.5 ? 1.0 : -1.0, q.y < 0.5 ? 1.0 : -1.0 );
  float w2 = 0.006 * 0.006;
  vec2 g = exp( - dq * dq / ( 2.0 * w2 ) );
  dh += ssQuiltStitch * 0.003 * sgn * dq / w2 * g * vec2( step( dq.x, dq.y ), step( dq.y, dq.x ) );
  // Cotangent frame of the cloth-meter UVs.
  vec3 dpx = dFdx( - vViewPosition );
  vec3 dpy = dFdy( - vViewPosition );
  vec2 dux = dFdx( vUv );
  vec2 duy = dFdy( vUv );
  vec3 p2 = cross( dpy, normal );
  vec3 p1 = cross( normal, dpx );
  vec3 T = p2 * dux.x + p1 * duy.x;
  vec3 B = p2 * dux.y + p1 * duy.y;
  float inv = inversesqrt( max( 1e-12, max( dot( T, T ), dot( B, B ) ) ) );
  normal = normalize( normal - clamp( dh.x, -1.5, 1.5 ) * T * inv - clamp( dh.y, -1.5, 1.5 ) * B * inv );
}
`;

/** §49.2: the cutaway's uniforms, shared by the duvet, its hem, the top sheet and the shadow materials. */
export interface BlanketCutUniforms {
  /** 1 while a cut plane applies; 0 = off (the default: nothing is discarded). */
  ssCutOn: { value: number };
  /** Bed-space plane (nx, ny, nz, d): fragments with n · p > d are discarded. */
  ssCutPlane: { value: Vector4 };
}

const CUT_VERTEX_PARS = /* glsl */ `
varying vec3 vSsCutPos;
`;

const CUT_VERTEX_BEGIN = /* glsl */ `
#include <begin_vertex>
vSsCutPos = position;
`;

const CUT_FRAGMENT_PARS = /* glsl */ `
uniform float ssCutOn;
uniform vec4 ssCutPlane;
varying vec3 vSsCutPos;
`;

const CUT_FRAGMENT_TEST = /* glsl */ `
#include <clipping_planes_fragment>
if ( ssCutOn > 0.5 && dot( ssCutPlane.xyz, vSsCutPos ) > ssCutPlane.w ) discard;
`;

export function createBlanketCutUniforms(): BlanketCutUniforms {
  return { ssCutOn: { value: 0 }, ssCutPlane: { value: new Vector4(1, 0, 0, 1e6) } };
}

/** §49.2: adds the cutaway patch (role 'cull') to a material drawing the blanket grid in bed space. */
export function addBlanketCut(material: Material, uniforms: BlanketCutUniforms): void {
  addShaderPatch(material, 'ss-blanket-cut', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = replaceOnce(shader.vertexShader, '#include <common>', `#include <common>\n${CUT_VERTEX_PARS}`, 'blanket cut varying');
    shader.vertexShader = replaceOnce(shader.vertexShader, '#include <begin_vertex>', CUT_VERTEX_BEGIN, 'blanket cut position');
    shader.fragmentShader = replaceOnce(shader.fragmentShader, '#include <common>', `#include <common>\n${CUT_FRAGMENT_PARS}`, 'blanket cut uniforms');
    shader.fragmentShader = replaceOnce(shader.fragmentShader, '#include <clipping_planes_fragment>', CUT_FRAGMENT_TEST, 'blanket cut test');
  }, undefined, 'cull');
}

/** §49.2: shadow materials (directional / spot depth, point-light distance) with the cut, used only while it is on. */
export function createBlanketCutShadows(uniforms: BlanketCutUniforms): { depth: MeshDepthMaterial; distance: MeshDistanceMaterial } {
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  depth.name = 'blanket-cut-depth';
  addBlanketCut(depth, uniforms);
  const distance = new MeshDistanceMaterial();
  distance.name = 'blanket-cut-distance';
  addBlanketCut(distance, uniforms);
  return { depth, distance };
}

/** §49.2: writes the cut plane (null = off) into the uniforms; true when the flag changed. */
export function setBlanketCut(uniforms: BlanketCutUniforms, plane: CutPlane | null): boolean {
  const on = plane ? 1 : 0;
  const changed = uniforms.ssCutOn.value !== on;
  uniforms.ssCutOn.value = on;
  if (plane) uniforms.ssCutPlane.value.set(plane[0], plane[1], plane[2], plane[3]);
  return changed;
}

export function createBlanketMaterial(): MeshPhysicalMaterial {
  const material = new MeshPhysicalMaterial({
    color: new Color(DEFAULT_BLANKET_COLOR), roughness: 0.95, metalness: 0, side: DoubleSide,
    sheen: 0.35, sheenRoughness: 0.6, sheenColor: new Color('#ffffff'), vertexColors: true,
  });
  material.name = 'blanket';
  const uniforms: QuiltUniforms = { ssQuiltCell: { value: 0.32 }, ssQuiltPuff: { value: 0 }, ssQuiltStitch: { value: 0 } };
  material.userData.quilt = uniforms;
  material.defines = { ...material.defines, USE_UV: '' };
  addShaderPatch(material, 'ss-blanket-puff', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', VERTEX_BEGIN);
  }, undefined, 'vertex');
  addShaderPatch(material, 'ss-blanket-quilt', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', FRAGMENT_COLOR)
      .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL);
  }, undefined, 'albedo');
  // §49.2: the cutaway (off until a cut plane is set).
  const cut = createBlanketCutUniforms();
  material.userData.cut = cut;
  addBlanketCut(material, cut);
  return material;
}

/** §49.2: the cutaway uniforms of a blanket material (createBlanketMaterial), or null. */
export function blanketCutOf(material: Material): BlanketCutUniforms | null {
  return (material.userData.cut as BlanketCutUniforms | undefined) ?? null;
}

const tint = new Color();

/**
 * Applies the linen look: tint, texture set (null = untextured), the normal strength for the wrinkle amount and
 * (BLQ2) the fabric preset's roughness, sheen and quilting.
 */
export function applyBlanketLook(material: MeshPhysicalMaterial, color: string, textures: SurfaceTextures | null, wrinkle: number,
  roughness = 0.95, fabric?: FabricLook): void {
  material.color.set(color);
  const changed = material.map !== (textures?.map ?? null);
  material.map = textures?.map ?? null;
  material.normalMap = textures?.normalMap ?? null;
  material.roughnessMap = textures?.roughnessMap ?? null;
  // The preset's roughness, scaled by how rough the linen texture is relative to plain linen (0.95).
  material.roughness = Math.min(1, Math.max(0.2, fabric ? fabric.roughness * (roughness / 0.95) : roughness));
  const strength = (0.45 + 0.9 * Math.min(1, Math.max(0, wrinkle))) * (fabric?.normal ?? 1);
  material.normalScale.set(strength, strength);
  if (fabric) {
    material.sheen = fabric.sheen;
    material.sheenRoughness = fabric.sheenRoughness;
    material.sheenColor.copy(tint.set('#ffffff').lerp(material.color, fabric.sheenTint));
  }
  const quilt = material.userData.quilt as QuiltUniforms | undefined;
  if (quilt) {
    quilt.ssQuiltCell.value = fabric?.quilt?.cell ?? 0.32;
    quilt.ssQuiltPuff.value = fabric?.quilt?.puff ?? 0;
    quilt.ssQuiltStitch.value = fabric?.quilt?.stitch ?? 0;
  }
  if (changed) material.needsUpdate = true;
}

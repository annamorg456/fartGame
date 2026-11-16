// Material side of SMOOTH1 (SPEC §5.9): the subdivided mesh of a body or garment is an InstancedMesh with one
// instance, so three.js compiles its program with USE_INSTANCING; under that define the vertex shader reads the
// vertex's deformed position and normal from the pass textures (attribute `ssRef` = texel). The skinned source mesh
// keeps the same material and the plain program, so one patched material serves level 0 and the smooth levels.
// Shared garment materials get a per-character clone with the same patches (the textures are per character).
import { type Material, MeshDepthMaterial, MeshDistanceMaterial, RGBADepthPacking, type Texture } from 'three';
import { type BodyMask, patchMaskedMaterial } from '../outfit/maskMaterial.ts';
import { addShaderPatch, replaceOnce, type ShaderPatch } from '../materials/shaderPatch.ts';
import { SUBDIV_TEX_WIDTH } from './subdivMesh.ts';

export interface SubdivUniforms {
  ssSubPos: { value: Texture | null };
  ssSubNrm: { value: Texture | null };
}

const uniformsOf = new WeakMap<Material, SubdivUniforms>();

const W = SUBDIV_TEX_WIDTH;
const HEADER = `#ifdef USE_INSTANCING
attribute float ssRef;
uniform highp sampler2D ssSubPos;
uniform highp sampler2D ssSubNrm;
ivec2 ssSubTexel() { int i = int( ssRef + 0.5 ); return ivec2( i % ${W}, i / ${W} ); }
#endif
`;

/** Adds the subdivision read to a material (idempotent) and returns its texture uniforms. */
export function patchSubdiv(material: Material): SubdivUniforms {
  const existing = uniformsOf.get(material);
  if (existing) return existing;
  const uniforms: SubdivUniforms = { ssSubPos: { value: null }, ssSubNrm: { value: null } };
  uniformsOf.set(material, uniforms);
  addShaderPatch(material, 'ss-subdiv', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let vs = HEADER + shader.vertexShader;
    if (vs.includes('#include <beginnormal_vertex>')) {
      vs = vs.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
#ifdef USE_INSTANCING
	objectNormal = normalize( texelFetch( ssSubNrm, ssSubTexel(), 0 ).xyz );
#endif`);
    }
    shader.vertexShader = replaceOnce(vs, '#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
	transformed = texelFetch( ssSubPos, ssSubTexel(), 0 ).xyz;
#endif`, 'subdiv position');
  });
  return uniforms;
}

/**
 * ANIME2: a style variant of a patched material reads the same pass textures as its source (one uniform object, so
 * `setSubdivTextures` on either reaches both and `patchSubdiv` on the variant is a no-op).
 */
export function shareSubdivUniforms(variant: Material, source: Material): void {
  const uniforms = uniformsOf.get(source);
  if (uniforms) uniformsOf.set(variant, uniforms);
}

/** ANIME2: true for a style variant (viewport/style/variants.ts marks them; the deform pass keeps their clones). */
export function isStyleVariant(material: Material): boolean {
  return (material.userData as { ssStyleVariant?: unknown }).ssStyleVariant === true;
}

interface PatchedUserData {
  ssPatches?: Map<string, ShaderPatch>;
}

/** A per-character copy of a shared material with the same shader patches plus the subdivision read. */
export function cloneForSubdiv(source: Material): Material {
  const clone = source.clone();
  const patches = (source.userData as PatchedUserData).ssPatches;
  if (patches instanceof Map) for (const [key, patch] of patches) addShaderPatch(clone, key, patch);
  patchSubdiv(clone);
  return clone;
}

/** Shadow-map materials of a subdivided mesh (with the body mask when given). */
export function subdivShadowMaterials(mask: BodyMask | null): { depth: MeshDepthMaterial; distance: MeshDistanceMaterial } {
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  const distance = new MeshDistanceMaterial();
  if (mask) {
    patchMaskedMaterial(depth, mask);
    patchMaskedMaterial(distance, mask);
  }
  patchSubdiv(depth);
  patchSubdiv(distance);
  return { depth, distance };
}

/** Points the patched material(s) at a level's pass textures. */
export function setSubdivTextures(materials: readonly Material[], position: Texture | null, normal: Texture | null): void {
  for (const material of materials) {
    const u = uniformsOf.get(material);
    if (!u) continue;
    u.ssSubPos.value = position;
    u.ssSubNrm.value = normal;
  }
}

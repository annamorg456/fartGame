// Style material variants (ANIME2, SPEC §46.2, D1/D2; ANIME3 per role, §46.3). A variant is a clone of a source
// material (same class, maps, alpha mode, side, defines) that re-applies the source's patches its kind and role keep
// (toon: vertex, cull and albedo; normal only with "Surface detail"; a few lighting patches by key, toonRoles.ts;
// outline and mask: vertex and cull) and adds its own patch (`ss-toon`, with the variant's own `ssToonMat` values).
// The source is never modified. Variants are cached per source (WeakMap) and kind/role, rebuilt when the source's
// patch set changes, and synced cheaply on every swap (colour, maps, emissive, opacity, alpha test, visibility, gloss),
// so Properties edits show live in every style. The no-room shadow floor (ShadowMaterial) gets a tinted catcher.
// ANIME5: every variant marks or clears the room stencil bit (scopeStencil.ts) for the edge pass's room scope.
import type { Color, Material, MeshPhysicalMaterial, ShadowMaterial, Texture, Vector2 } from 'three';
import { addShaderPatch, type PatchRole, patchesOf, patchRoleOf, type ShaderPatch } from '../../character/materials/shaderPatch.ts';
import { shareSubdivUniforms } from '../../character/subdiv/subdivMaterial.ts';
import type { StyleRole, VariantKind } from '../../style/registry.ts';
import { glossOf } from '../../style/anime/toon.ts';
import { createToonMaterialUniform, toonCatcher, type ToonMaterialUniform, toonPatchFor } from './toonShader.ts';
import { roleKeepsPatch, toonMaterialParams, toonRole, toonSlot } from './toonRoles.ts';
import { writesRoomStencil } from '../../style/edges.ts';
import { applyScopeStencil } from './scopeStencil.ts';

/** Pure: whether a variant of `kind` keeps a source patch of `role`. */
export function keepsPatch(kind: VariantKind, role: PatchRole, surfaceDetail: boolean): boolean {
  if (role === 'vertex' || role === 'cull') return true;
  if (kind !== 'toon') return false;
  if (role === 'albedo') return true;
  return role === 'normal' && surfaceDetail;
}

/** Pure: the keys a variant keeps, in the source's order. */
export function keptPatchKeys(patches: ReadonlyArray<readonly [key: string, role: PatchRole]>, kind: VariantKind,
  surfaceDetail: boolean): string[] {
  return patches.filter(([, role]) => keepsPatch(kind, role, surfaceDetail)).map(([key]) => key);
}

const patchIds = new WeakMap<ShaderPatch, number>();
let nextPatchId = 1;

function patchId(patch: ShaderPatch): number {
  let id = patchIds.get(patch);
  if (id === undefined) {
    id = nextPatchId++;
    patchIds.set(patch, id);
  }
  return id;
}

type AnyMaterial = Material & {
  color?: Color; map?: Texture | null; emissive?: Color; emissiveMap?: Texture | null; emissiveIntensity?: number;
  normalMap?: Texture | null; normalScale?: Vector2; alphaMap?: Texture | null; vertexColors?: boolean;
  envMap?: Texture | null; envMapIntensity?: number; isMeshStandardMaterial?: boolean; isMeshPhysicalMaterial?: boolean;
  isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean; defines?: Record<string, unknown>; transmission?: number;
  roughness?: number; shininess?: number; isShadowMaterial?: boolean;
};

/** True for material classes the toon patch can light (three's Standard/Physical, Lambert and Phong). */
export function toonCapable(material: Material): boolean {
  const m = material as AnyMaterial;
  return m.isMeshStandardMaterial === true || m.isMeshLambertMaterial === true || m.isMeshPhongMaterial === true;
}

/** Pure: what makes a variant stale: its kind and role class, the source's patches (keys and functions) and defines. */
export function variantSignature(kind: VariantKind, roleClass: string, patches: ReadonlyArray<readonly [string, number]>,
  defines: unknown, surfaceDetail: boolean): string {
  return `${kind}|${roleClass}|${surfaceDetail ? 1 : 0}|${patches.map(([k, id]) => `${k}#${id}`).join(',')}|${JSON.stringify(defines ?? {})}`;
}

interface Entry {
  material: Material;
  signature: string;
}

const cache = new WeakMap<Material, Map<string, Entry>>();
const sourceOf = new WeakMap<Material, Material>();
const glassVariants = new WeakSet<Material>();
const catchers = new WeakSet<Material>();
/** Each toon variant's own `ssToonMat` and role (synced per swap from the source's gloss). */
const toonMats = new WeakMap<Material, { uniform: ToonMaterialUniform; role: StyleRole }>();

/** Variants built so far (perf HUD, tests). */
export const variantStats = { built: 0 };

/** The source a variant was made from (null for a source). */
export function variantSource(material: Material): Material | null {
  return sourceOf.get(material) ?? null;
}

/** Pure: a role's cache slot (ANIME3: every role its own variant: defines and `ssToonMat` differ per role). */
export function roleClass(role: StyleRole): string {
  return toonSlot(role);
}

/**
 * The variant of `source` for `kind` (null when the class cannot be styled). Cached; rebuilt (the old one disposed)
 * when the source's patch set or defines changed.
 */
export function variantFor(source: Material, kind: VariantKind, role: StyleRole, surfaceDetail = false): Material | null {
  if (kind !== 'toon' || !toonRole(role)) return null;
  if ((source as AnyMaterial).isShadowMaterial) return catcherFor(source);
  if (!toonCapable(source)) return null;
  const rc = roleClass(role);
  const patches = [...patchesOf(source)].map(([key, patch]) => [key, patchId(patch)] as const);
  const signature = variantSignature(kind, rc, patches, (source as AnyMaterial).defines, surfaceDetail);
  let byKind = cache.get(source);
  if (!byKind) cache.set(source, (byKind = new Map()));
  const slot = `${kind}:${rc}`;
  const known = byKind.get(slot);
  if (known?.signature === signature) return known.material;
  known?.material.dispose();
  const material = buildToon(source, role, surfaceDetail);
  byKind.set(slot, { material, signature });
  variantStats.built++;
  return material;
}

/** A clone without the source's userData (Material.copy deep-copies it through JSON; ours holds live objects). */
export function cloneBare(source: Material): Material {
  const userData = source.userData;
  source.userData = {};
  try {
    return source.clone();
  } finally {
    source.userData = userData;
  }
}

/** The shadow catcher of the no-room floor (§46.3): the shadow tint colour at the tint strength. */
function catcherFor(source: Material): Material {
  let byKind = cache.get(source);
  if (!byKind) cache.set(source, (byKind = new Map()));
  const known = byKind.get('catcher');
  if (known) return known.material;
  const material = cloneBare(source);
  material.userData = { ssStyleVariant: true, ssStyleRole: 'prop' };
  material.name = `${source.name || source.type}:catcher`;
  catchers.add(material);
  applyScopeStencil(material, source, false);
  sourceOf.set(material, source);
  byKind.set('catcher', { material, signature: 'catcher' });
  variantStats.built++;
  syncVariant(material, source);
  return material;
}

function buildToon(source: Material, role: StyleRole, surfaceDetail: boolean): Material {
  const variant = cloneBare(source) as AnyMaterial;
  variant.userData = { ssStyleVariant: true, ssStyleRole: role };
  variant.name = `${source.name || source.type}:toon`;
  // ANIME5: the room stencil bit of the edge pass's "Room only" scope (set before anything clones the variant).
  applyScopeStencil(variant, source, writesRoomStencil(role));
  const defines = { ...((source as AnyMaterial).defines ?? {}) };
  const define = toonRole(role)?.define;
  if (define) defines[define] = '';
  variant.defines = defines;
  for (const [key, patch] of patchesOf(source)) {
    if (roleKeepsPatch('toon', role, key, patchRoleOf(key, patch), surfaceDetail)) addShaderPatch(variant, key, patch);
  }
  shareSubdivUniforms(variant, source);
  // No environment, PBR extras or transmission in the toon look (§46.3).
  if ('envMap' in variant) variant.envMap = null;
  if (variant.envMapIntensity !== undefined) variant.envMapIntensity = 0;
  if (variant.isMeshPhysicalMaterial) {
    const p = variant as unknown as MeshPhysicalMaterial;
    p.clearcoat = 0;
    p.sheen = 0;
    p.iridescence = 0;
    p.anisotropy = 0;
    if (p.transmission > 0) glassVariants.add(variant);
    p.transmission = 0;
  }
  const uniform = createToonMaterialUniform();
  toonMats.set(variant, { uniform, role });
  addShaderPatch(variant, 'ss-toon', toonPatchFor(uniform), undefined, 'lighting');
  sourceOf.set(variant, source);
  syncVariant(variant, source);
  return variant;
}

/** Thin toon glass (ANIME3 refines it): a flat tint at a low opacity. */
const GLASS_OPACITY = 0.28;

function syncTexture(variant: AnyMaterial, source: AnyMaterial, key: 'map' | 'emissiveMap' | 'normalMap' | 'alphaMap'): void {
  if (!(key in source) || variant[key] === source[key]) return;
  if ((variant[key] ?? null) === null || (source[key] ?? null) === null) variant.needsUpdate = true;
  variant[key] = source[key] ?? null;
}

/** The per-swap sync of the fields the editor edits (cheap; a map or alpha test appearing recompiles once). */
export function syncVariant(variantMaterial: Material, sourceMaterial: Material): void {
  const v = variantMaterial as AnyMaterial;
  const s = sourceMaterial as AnyMaterial;
  if (catchers.has(v)) {
    syncCatcher(v as unknown as ShadowMaterial, s as unknown as ShadowMaterial);
    return;
  }
  const own = toonMats.get(v);
  if (own) {
    const [floor, flat, rim, highlight] = toonMaterialParams(own.role, glossOf(s.roughness ?? null, s.shininess ?? null));
    own.uniform.value.set(floor, flat, rim, highlight);
  }
  if (v.color && s.color && !v.color.equals(s.color)) v.color.copy(s.color);
  if (v.emissive && s.emissive && !v.emissive.equals(s.emissive)) v.emissive.copy(s.emissive);
  if (s.emissiveIntensity !== undefined) v.emissiveIntensity = s.emissiveIntensity;
  syncTexture(v, s, 'map');
  syncTexture(v, s, 'emissiveMap');
  syncTexture(v, s, 'normalMap');
  syncTexture(v, s, 'alphaMap');
  if (v.normalScale && s.normalScale) v.normalScale.copy(s.normalScale).multiplyScalar(0.5);
  if ((v.alphaTest > 0) !== (s.alphaTest > 0)) v.needsUpdate = true;
  v.alphaTest = s.alphaTest;
  if (v.vertexColors !== undefined && s.vertexColors !== undefined && v.vertexColors !== s.vertexColors) {
    v.vertexColors = s.vertexColors;
    v.needsUpdate = true;
  }
  if (v.alphaToCoverage !== s.alphaToCoverage) {
    v.alphaToCoverage = s.alphaToCoverage;
    v.needsUpdate = true;
  }
  v.visible = s.visible;
  v.side = s.side;
  v.depthWrite = s.depthWrite;
  v.depthTest = s.depthTest;
  v.colorWrite = s.colorWrite;
  if (glassVariants.has(v)) {
    v.transparent = true;
    v.opacity = Math.min(s.opacity, GLASS_OPACITY);
    v.depthWrite = false;
  } else {
    v.transparent = s.transparent;
    v.opacity = s.opacity;
  }
}

function syncCatcher(v: ShadowMaterial, s: ShadowMaterial): void {
  v.color.copy(toonCatcher.color);
  v.opacity = s.opacity;
  v.transparent = s.transparent;
  v.visible = s.visible;
  v.depthWrite = s.depthWrite;
}

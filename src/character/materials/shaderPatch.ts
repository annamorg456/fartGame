// Composable onBeforeCompile patches: several systems (skin look, body mask) can patch one material.
// LGT3: a patch may say what it does in plain terms (a base color tint, a vertex cull by `maskCell`) so renderers that
// cannot run our shaders (the path tracer, SPEC §34.6) approximate it. The note is keyed by the patch function, so
// per-character clones that re-apply the same patches (cloneForSubdiv) keep it.
// ANIME2 (SPEC §46.2): a patch also has a role, so style variants (viewport/style/variants.ts) know which patches to
// keep: 'vertex' (moves vertices), 'cull' (hides triangles: must be kept, or masked skin shows under clothes),
// 'albedo' (base colour), 'normal' (surface detail) and 'lighting' (replaces the lighting). The role is keyed by the
// patch function like the plain note; PATCH_KEY_ROLES classifies every built-in key (read from each patch's code).
import type { Color, Material, WebGLProgramParametersWithUniforms } from 'three';

export type ShaderPatch = (shader: WebGLProgramParametersWithUniforms) => void;

/** What a patch does, for renderers without our shaders. Read at render time (uniform values change). */
export interface PlainLook {
  /** Linear multiplier of the material's base color (shader-side tints). */
  color?: () => Color;
  /** True when a vertex whose `maskCell` attribute is `cell` is culled by the patch. */
  hidesCell?: (cell: number) => boolean;
}

const plainLooks = new WeakMap<ShaderPatch, PlainLook>();

export type PatchRole = 'vertex' | 'cull' | 'albedo' | 'normal' | 'lighting';

const patchRoles = new WeakMap<ShaderPatch, PatchRole>();

/**
 * ANIME2: the role of every built-in patch key, from reading each patch. Mixed patches take the role of what they
 * must not lose: `ss-eye-detail` and `ss-mouth-interior` scale the lit result (lighting), `ss-skin-living` uses the
 * skin lighting's globals (lighting, it goes with `ss-skin`), the garment look edits roughness and sheen too (albedo),
 * the fabric detail's hem and inside shading ride with its weave normals (normal).
 */
export const PATCH_KEY_ROLES: Readonly<Record<string, PatchRole>> = {
  'ss-subdiv': 'vertex', 'ss-soft': 'vertex', 'ss-hair-motion': 'vertex', 'ss-hair-push': 'vertex', 'ss-eye-gaze': 'vertex',
  'ss-blanket-puff': 'vertex',
  'ss-mask': 'cull', 'ss-pair-cull': 'cull',
  'ss-skin-tint': 'albedo', 'ss-iris': 'albedo', 'ss-card': 'albedo', 'ss-card-roots': 'albedo', 'ss-garment': 'albedo',
  'ss-garment-z': 'albedo', 'ss-blanket-quilt': 'albedo',
  'ss-wrinkle': 'normal',
  'ss-skin': 'lighting', 'ss-skin-living': 'lighting', 'ss-eye-detail': 'lighting', 'ss-mouth-interior': 'lighting',
};

/** ANIME2: a key's role from the table (`ss-fabric-*` = normal); unknown keys are 'lighting' (variants drop them). */
export function keyRole(key: string): PatchRole {
  return PATCH_KEY_ROLES[key] ?? (key.startsWith('ss-fabric-') ? 'normal' : 'lighting');
}

/** ANIME2: the role of a patch on a material (the role given when it was added, else its key's). */
export function patchRoleOf(key: string, patch: ShaderPatch): PatchRole {
  return patchRoles.get(patch) ?? keyRole(key);
}

/** ANIME2: the patches of a material in the order they apply (empty when none). */
export function patchesOf(material: Material): ReadonlyMap<string, ShaderPatch> {
  const patches = (material.userData as PatchedUserData).ssPatches;
  return patches instanceof Map ? patches : EMPTY;
}

const EMPTY: ReadonlyMap<string, ShaderPatch> = new Map();

interface PatchedUserData {
  ssPatches?: Map<string, ShaderPatch>;
}

export function addShaderPatch(material: Material, key: string, patch: ShaderPatch, plain?: PlainLook, role?: PatchRole): void {
  if (plain) plainLooks.set(patch, plain);
  if (role) patchRoles.set(patch, role);
  const data = material.userData as PatchedUserData;
  // Material.clone() deep-copies userData through JSON, which turns the Map into {}: start a fresh registry then
  // (clones also lose onBeforeCompile, so callers re-apply their patches to clones).
  if (!(data.ssPatches instanceof Map)) data.ssPatches = new Map();
  const patches = data.ssPatches;
  patches.set(key, patch);
  material.onBeforeCompile = (shader) => {
    for (const apply of patches.values()) apply(shader);
  };
  material.customProgramCacheKey = () => [...patches.keys()].sort().join('|');
  material.needsUpdate = true;
}

/** Replaces `search` in `source` and fails loudly if three.js changed the chunk we rely on. */
export function replaceOnce(source: string, search: string, replacement: string, context: string): string {
  if (!source.includes(search)) throw new Error(`Shader patch "${context}": anchor not found (three.js chunk changed?)`);
  return source.replace(search, replacement);
}

/** The plain notes of every patch on a material (LGT3). */
export function plainLooksOf(material: Material): PlainLook[] {
  const patches = (material.userData as PatchedUserData).ssPatches;
  if (!(patches instanceof Map)) return [];
  const out: PlainLook[] = [];
  for (const patch of patches.values()) {
    const plain = plainLooks.get(patch);
    if (plain) out.push(plain);
  }
  return out;
}

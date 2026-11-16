// The toon conversion per style role (ANIME3, SPEC §46.3 table). A role says which of the source's shader patches the
// toon variant keeps (vertex and cull always; albedo for every drawn role; normal detail only with "Surface detail";
// a few lighting patches by key, like the dark-mouth rule), the define that switches on its own shader code (eye
// catchlight, hair angel ring, glass streak, flat walls, skin tint and blush), and the per-material values the toon
// shader reads from `ssToonMat`: a lighting floor (eyes never band dark), flat shading (brows), the rim's and the
// highlight's share. Pure: no three.js objects.
import type { PatchRole } from '../../character/materials/shaderPatch.ts';
import type { StyleRole, VariantKind } from '../../style/registry.ts';

export type HighlightKind = 'none' | 'gloss';

export interface ToonRoleSpec {
  /** Source patch roles the variant keeps besides vertex and cull. */
  keeps: readonly PatchRole[];
  /** Source patch keys kept whatever their role (§46.3: the dark-mouth rule). */
  keepKeys: readonly string[];
  /** The define of the role's own shader code (null = the base toon shading). */
  define: string | null;
  /** Lighting floor relative to the fully lit colour (0 = none). */
  floor: number;
  /** Flat: the colour ignores the light direction and sits at the floor (brows). */
  flat: boolean;
  /** Share of the rim light (0 = no rim). */
  rim: number;
  /** 'gloss' = the toon highlight on glossy materials (roughness < 0.4). */
  highlight: HighlightKind;
}

const BASE: ToonRoleSpec = { keeps: ['albedo'], keepKeys: [], define: null, floor: 0, flat: false, rim: 1, highlight: 'none' };

const spec = (over: Partial<ToonRoleSpec>): ToonRoleSpec => ({ ...BASE, ...over });

/** §46.3 per role (particle, backdrop and helper are never styled: null). */
export const TOON_ROLES: Readonly<Record<StyleRole, ToonRoleSpec | null>> = {
  skin: spec({ define: 'SS_TOON_SKIN' }),
  eye: spec({ define: 'SS_TOON_EYE', floor: 0.85, rim: 0 }),
  mouth: spec({ keepKeys: ['ss-mouth-interior'], rim: 0 }),
  brow: spec({ floor: 0.6, flat: true, rim: 0 }),
  hair: spec({ define: 'SS_TOON_HAIR' }),
  garment: spec({}),
  underlayer: spec({}),
  prop: spec({ highlight: 'gloss' }),
  furniture: spec({ highlight: 'gloss' }),
  room: spec({ define: 'SS_TOON_ROOM', rim: 0 }),
  glass: spec({ define: 'SS_TOON_GLASS', rim: 0.5 }),
  emissive: spec({ rim: 0 }),
  blanket: spec({ rim: 0.8 }),
  vrm: spec({}),
  particle: null,
  backdrop: null,
  helper: null,
};

/** The role's conversion (null = drawn with its source material). */
export function toonRole(role: StyleRole): ToonRoleSpec | null {
  return TOON_ROLES[role] ?? null;
}

/**
 * Pure: whether a variant of `kind` for `role` keeps a source patch (`key`, `patchRole`). Vertex and cull patches are
 * always kept (masked skin must stay hidden under clothes); outline and mask variants keep only those.
 */
export function roleKeepsPatch(kind: VariantKind, role: StyleRole, key: string, patchRole: PatchRole,
  surfaceDetail: boolean): boolean {
  if (patchRole === 'vertex' || patchRole === 'cull') return true;
  if (kind !== 'toon') return false;
  const r = toonRole(role);
  if (!r) return false;
  if (r.keepKeys.includes(key)) return true;
  if (patchRole === 'normal') return surfaceDetail && r.keeps.includes('albedo');
  return r.keeps.includes(patchRole);
}

/** Pure: the per-material toon values (`ssToonMat`: floor, flat, rim, highlight) for a role and a material's gloss. */
export function toonMaterialParams(role: StyleRole, gloss: number): [number, number, number, number] {
  const r = toonRole(role);
  if (!r) return [0, 0, 0, 0];
  return [r.floor, r.flat ? 1 : 0, r.rim, r.highlight === 'gloss' ? Math.min(1, Math.max(0, gloss)) : 0];
}

/** Pure: the variant cache slot of a role (roles that share a define and a patch filter share code, not uniforms). */
export function toonSlot(role: StyleRole): string {
  return role;
}

// Layout of the soft-tissue tail of a character's bone texture (FLESH1 deform.ts, FLESH2 living.ts, CLIP2
// contactPush.ts), in vec4 texels counted from the start of the tail:
//   0                    header: magic, contact count, FLESH2 on, dent scale
//   REGION_BASE …        FLESH1 region offsets (one per region)
//   CONTACT_BASE …       FLESH1 contact primitives (three per contact)
//   LIVING_BASE …        FLESH2 flex and breathing amounts
//   CLIP_BASE …          CLIP2: header (magic, loose-garment weight, own capsules, hair planes), the character's own
//                        neck/chest/shoulder capsules for its hair (two texels each), hair-only planes (pillows, two each)
//   CLOTH_BASE …         QR9: header (magic, on), the wrinkle amounts (two texels: eight joints), then per garment chain
//                        three bone rotations, three translations and an info texel (root height, span, root fade, on)
// Shared by every shader that reads the tail, so the GLSL generators need no imports of each other. Pure.
import { MAX_CONTACTS } from './contacts.ts';
import { LIVING_BASE, LIVING_TEXELS } from './living.ts';
import { REGION_COUNT } from './regions.ts';

export const SOFT_MAGIC = 7389;
export const REGION_BASE = 1;
export const CONTACT_BASE = REGION_BASE + REGION_COUNT;
export const CONTACT_END = CONTACT_BASE + MAX_CONTACTS * 3;

/** CLIP2 (SPEC §41): garment and hair push data. */
export const CLIP_MAGIC = 4127;
export const CLIP_BASE = LIVING_BASE + LIVING_TEXELS;
export const MAX_PUSH_CAPSULES = 4;
export const MAX_PUSH_PLANES = 2;
export const CLIP_CAPSULE_BASE = CLIP_BASE + 1;
export const CLIP_PLANE_BASE = CLIP_CAPSULE_BASE + MAX_PUSH_CAPSULES * 2;
export const CLIP_TEXELS = 1 + MAX_PUSH_CAPSULES * 2 + MAX_PUSH_PLANES * 2;

/** QR9 (SPEC §43.9): garment spring chains and dynamic wrinkles. */
export const CLOTH_MAGIC = 5281;
export const CLOTH_BASE = CLIP_BASE + CLIP_TEXELS;
export const CLOTH_WRINKLE_BASE = CLOTH_BASE + 1;
export const CLOTH_CHAIN_BASE = CLOTH_BASE + 3;
/** Chains a character's garments may use together (clothProfiles.ts blocks: upper 10, lower 12, outer 12). */
export const CLOTH_CHAINS = 34;
/** Per chain: 3 rotations, 3 translations, 1 info texel. */
export const CLOTH_CHAIN_TEXELS = 7;
export const CLOTH_TEXELS = 3 + CLOTH_CHAINS * CLOTH_CHAIN_TEXELS;

/** Texels (vec4) reserved at the end of the bone texture. */
export const SOFT_TEXELS = Math.ceil((CLOTH_BASE + CLOTH_TEXELS) / 4) * 4;

/** GLSL: fetches tail texel `i` of the bound bone texture (needs `boneTexture`, i.e. after skinning_pars_vertex). */
export function tailFetchGlsl(name: string): string {
  return /* glsl */ `
vec4 ${name}( const in int i ) {
	int size = textureSize( boneTexture, 0 ).x;
	int n = size * size - ${SOFT_TEXELS} + i;
	return texelFetch( boneTexture, ivec2( n % size, n / size ), 0 );
}`;
}

// Render styles (ANIME2, SPEC §46.2). A style is a way to draw the same scene: Standard (the source materials, the
// scene's lights, the post stack as before) or Anime (toon variants of the materials, the anime light rig). A style
// never changes the document (§46.0): the viewport style is editor state, the project style is `render.style`, a
// render job carries its own. Standard is the identity: no variant, no rig, no extra pass. Pure, React-free.

export type StyleId = 'standard' | 'anime';
export const STYLE_IDS: readonly StyleId[] = ['standard', 'anime'];

/** Material variants a style (or a later pass) derives from a source material (variants.ts). */
export type VariantKind = 'toon' | 'outline' | 'mask';

export interface StyleDefinition {
  id: StyleId;
  label: string;
  hint: string;
  /** 'standard' = the source materials; otherwise the variant every styled mesh draws with. */
  variant: 'standard' | VariantKind;
  /** 'scene' = the scene's lights as they are; 'anime' = the anime key and ambient, scene lights as practicals. */
  lightRig: 'scene' | 'anime';
  /** Ink outlines are available (ANIME4/ANIME5). */
  outlines: boolean;
  post: {
    /** The anime edge pass (ANIME5). */
    edges: boolean;
    /** FX layer items marked "Anime only" draw (ANIME12). */
    animeFx: boolean;
    /** 'scene' = the lighting preset's tone mapping and exposure; 'neutral' = Neutral at exposure 1 (§46.3). */
    toneMapping: 'scene' | 'neutral';
  };
  /** Stepped animation applies by default (ANIME6; Standard steps only with "Also in Standard"). */
  stepping: boolean;
  /**
   * Follow-up #43: how effects draw (fart clouds, the lingering wisp, stink lines): 'soft' puffs, or 'drawn' (flat
   * colours in two tones with an ink outline, like a drawing).
   */
  effects: 'soft' | 'drawn';
  /** The settings block of the style in `render` (null = none). */
  settings: 'anime' | null;
}

export const STYLES: Readonly<Record<StyleId, StyleDefinition>> = {
  standard: {
    id: 'standard', label: 'Standard', hint: 'The realistic look: physically based materials and the scene lights',
    variant: 'standard', lightRig: 'scene', outlines: false,
    post: { edges: false, animeFx: false, toneMapping: 'scene' }, stepping: false, effects: 'soft', settings: null,
  },
  anime: {
    id: 'anime', label: 'Anime', hint: 'Cel shading: flat colour bands, a hard shadow edge and coloured shadows',
    variant: 'toon', lightRig: 'anime', outlines: true,
    post: { edges: true, animeFx: true, toneMapping: 'neutral' }, stepping: true, effects: 'drawn', settings: 'anime',
  },
};

export function isStyleId(value: unknown): value is StyleId {
  return typeof value === 'string' && (STYLE_IDS as readonly string[]).includes(value);
}

export function styleDefinition(id: StyleId): StyleDefinition {
  return STYLES[id] ?? STYLES.standard;
}

/**
 * What a styled mesh is (`userData.ssStyleRole`, SPEC §46.2): the role picks the toon conversion (§46.3) and the
 * outline default (§46.5). 'helper' is never styled.
 */
export type StyleRole =
  | 'skin' | 'eye' | 'mouth' | 'brow' | 'hair' | 'garment' | 'underlayer' | 'prop' | 'room' | 'furniture' | 'glass'
  | 'emissive' | 'blanket' | 'vrm' | 'particle' | 'backdrop' | 'helper';

export const STYLE_ROLES: readonly StyleRole[] = [
  'skin', 'eye', 'mouth', 'brow', 'hair', 'garment', 'underlayer', 'prop', 'room', 'furniture', 'glass', 'emissive',
  'blanket', 'vrm', 'particle', 'backdrop', 'helper',
];

/** Roles whose meshes keep their source materials in every style (particles until ANIME13, backdrops, helpers). */
export const UNSTYLED_ROLES: ReadonlySet<StyleRole> = new Set<StyleRole>(['particle', 'backdrop', 'helper']);

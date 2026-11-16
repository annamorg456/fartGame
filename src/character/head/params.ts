// Head parameters (SPEC §5.5) and hair parameters (§5.6): face presets with a two-preset blend, skin tone, eyes,
// brows, facial hair, a held expression and the mouth_open slider. Pure data and math; the runtime turns the
// influences into morph target weights and the colors into material tints.
import type { Sex } from '../body/params.ts';
import { BAKED_EXPRESSIONS, FACE_PRESETS, type PresetId } from './presets.ts';

/** QR5: every expression preset (presets.ts). */
export type ExpressionId = PresetId;

export interface HeadParams {
  /** Face preset `a` (1–6), an optional second preset `b`, and the mix toward `b` (0–1). */
  face: { a: number; b: number | null; mix: number };
  /** Skin tone, sRGB hex: one of the palette tones or a custom color. */
  skin: string;
  /** Iris color, sRGB hex. */
  eyes: string;
  /** Brow style (1–4); `color: null` follows the hair color. */
  brows: { style: number; color: string | null };
  /** Stubble overlay strength (0–1). */
  stubble: number;
  /** Beard asset id (`hair.beard_*`) or none. */
  beardId: string | null;
  /** Held expression (Face tab test row, still images) at `amount` (0–1). */
  expression: { id: ExpressionId | null; amount: number };
  /** The mouth_open morph (0–1); talking drives it later (SPEC §31). */
  mouthOpen: number;
}

export interface HairParams {
  /** Manifest id (`hair.<style>`), the built-in buzz cut, or null for bald. */
  styleId: string | null;
  /** sRGB hex. */
  color: string;
  /** Darker roots (0–1). */
  rootDarkening: number;
}

export const FACE_COUNT = 6;
export const BROW_STYLES = 4;
/** The buzz cut is a scalp overlay on the skin, not a mesh (SPEC §5.6). */
export const BUZZ_STYLE_ID = 'builtin.buzz';

export const FACE_NAMES: Record<Sex, readonly string[]> = {
  female: ['Ava', 'Mia', 'Hana', 'Zola', 'Ines', 'Priya'],
  male: ['Leo', 'Sam', 'Kenji', 'Malik', 'Viktor', 'Omar'],
};

/** The expression presets (QR5: the B6 five first, then the unit-made ones). */
export const EXPRESSIONS: ReadonlyArray<{ id: ExpressionId; label: string }> = FACE_PRESETS.map((p) => ({ id: p.id, label: p.label }));

/**
 * The skin tones, lightest first (sRGB). Follow-up #59 (asked for in chat): only the four light ones stay, for the look
 * (without a true skin render the light tones look far better); the eight darker ones were removed.
 */
export const SKIN_TONES: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Porcelain', color: '#f3dccd' }, { name: 'Ivory', color: '#eccdb6' }, { name: 'Light', color: '#e3bd9f' },
  { name: 'Light beige', color: '#d9ad8b' },
];

/**
 * The iris colours (sRGB). Follow-up #62 (asked for in chat): 'all eyes must be brown, no blue or any other color'. Only
 * natural mid browns stay (hazel, amber, green, blue, grey and light blue were removed, and the old dark brown #3e2716,
 * which reads black in a dim scene). The first one is the default and the canonical brown; the custom colour field of
 * the Face tab still takes any colour.
 */
export const EYE_COLORS: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Brown', color: '#6b4428' }, { name: 'Deep brown', color: '#5e3d25' }, { name: 'Light brown', color: '#765030' },
];
/** The canonical brown: the default of a new character and what a non-brown eye is forced to (tools/filmLook.ts). */
export const BROWN_EYES: string = EYE_COLORS[0]!.color;
const BROWNS = new Set(EYE_COLORS.map((c) => c.color));
/** True for one of the shipped browns (exact palette match, case-insensitive). */
export const isBrownEye = (hex: string): boolean => BROWNS.has(hex.toLowerCase());

/** 10 hair colors (SPEC §5.6, sRGB). */
export const HAIR_COLORS: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'Black', color: '#171414' }, { name: 'Dark brown', color: '#30211a' }, { name: 'Brown', color: '#523726' },
  { name: 'Light brown', color: '#7d5c40' }, { name: 'Auburn', color: '#7e3b22' }, { name: 'Red', color: '#a6451f' },
  { name: 'Strawberry blond', color: '#c78d5f' }, { name: 'Blond', color: '#d8b57d' }, { name: 'Platinum', color: '#e9e1cd' },
  { name: 'Grey', color: '#9c9994' },
];

export const DEFAULT_HEAD: Readonly<HeadParams> = {
  face: { a: 1, b: null, mix: 0 },
  skin: SKIN_TONES[3]!.color,
  eyes: BROWN_EYES,
  brows: { style: 1, color: null },
  stubble: 0,
  beardId: null,
  expression: { id: null, amount: 1 },
  mouthOpen: 0,
};

export const DEFAULT_HAIR: Record<Sex, Readonly<HairParams>> = {
  female: { styleId: 'hair.ponytail', color: HAIR_COLORS[2]!.color, rootDarkening: 0.3 },
  male: { styleId: 'hair.short', color: HAIR_COLORS[1]!.color, rootDarkening: 0.3 },
};

export const FACE_MORPHS: readonly string[] = Array.from({ length: FACE_COUNT }, (_, i) => `face_${i + 1}`);
export const MOUTH_MORPHS = ['mouth_open', 'lips_part'] as const;
export const BLINK_MORPHS = ['blink_l', 'blink_r'] as const;
/** Every head morph name: always written, so changes overwrite earlier values. */
export const HEAD_MORPHS: readonly string[] = [...FACE_MORPHS, ...MOUTH_MORPHS, ...BLINK_MORPHS, ...BAKED_EXPRESSIONS];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const HEX = /^#[0-9a-fA-F]{6}$/;
const hexOr = (value: string, fallback: string): string => (HEX.test(value) ? value : fallback);
const preset = (v: number): number => Math.round(clamp(v, 1, FACE_COUNT));

/** Clamps every value into range (file input, scripted edits). */
export function clampHead(head: HeadParams): HeadParams {
  return {
    face: { a: preset(head.face.a), b: head.face.b === null ? null : preset(head.face.b), mix: clamp(head.face.mix, 0, 1) },
    skin: hexOr(head.skin, DEFAULT_HEAD.skin),
    eyes: hexOr(head.eyes, DEFAULT_HEAD.eyes),
    brows: { style: Math.round(clamp(head.brows.style, 1, BROW_STYLES)), color: head.brows.color && HEX.test(head.brows.color) ? head.brows.color : null },
    stubble: clamp(head.stubble, 0, 1),
    beardId: head.beardId,
    expression: { id: head.expression.id, amount: clamp(head.expression.amount, 0, 1) },
    mouthOpen: clamp(head.mouthOpen, 0, 1),
  };
}

/** Morph weights for the face blend (two presets at most). */
export function faceInfluences(face: HeadParams['face']): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(FACE_MORPHS.map((m) => [m, 0]));
  const a = preset(face.a);
  const b = face.b === null ? null : preset(face.b);
  const mix = b === null || b === a ? 0 : clamp(face.mix, 0, 1);
  out[`face_${a}`] = 1 - mix;
  if (b !== null && b !== a) out[`face_${b}`] = mix;
  return out;
}

/**
 * Every head morph weight: face blend, held expression, mouth (mouth_open plus a little lips_part, SPEC §31.3) and
 * blinks. `blink` is the current eyelid closure (0–1) from the idle blinker.
 */
export function headInfluences(head: HeadParams, blink = 0): Record<string, number> {
  const out: Record<string, number> = { ...faceInfluences(head.face) };
  for (const id of BAKED_EXPRESSIONS) out[id] = head.expression.id === id ? clamp(head.expression.amount, 0, 1) : 0;
  const mouth = clamp(head.mouthOpen, 0, 1);
  out.mouth_open = mouth;
  out.lips_part = Math.min(1, mouth * 0.6);
  const closure = clamp(blink, 0, 1);
  out.blink_l = closure;
  out.blink_r = closure;
  return out;
}

/** The brow color: its own, or the hair color by default (SPEC §5.5). */
export function browColor(head: HeadParams, hair: HairParams): string {
  return head.brows.color ?? hair.color;
}

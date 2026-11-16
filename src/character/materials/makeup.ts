// Makeup (follow-up #45, SPEC §49.5): lipstick, blush and eyeshadow per character. The document keeps a colour (sRGB
// hex, static) and an amount (0–1, keyframeable as character.makeup.lips / .cheeks / .eyes) per region; the skin tint
// patch (tint.ts) applies them through the body's makeup mask (characters/<sex>/skin_makeup.webp over the head UV
// island: R lips, G cheeks, B upper eyelids):
// - lips: the colour replaces the skin tone, keeping the texture's detail (its luminance over the neutral mean);
// - cheeks: a multiplicative blush (the colour normalised to its brightest channel, so it never brightens);
// - eyes: the upper lids tinted like the lips, a little lighter-handed.
// Pure: defaults, clamping, the uniform values, key ramps for templates and a CPU reference of the shader's colour
// math (tests). No React.
import type { Keyframe } from '../../animation/timeline/model.ts';

export const MAKEUP_REGIONS = ['lips', 'cheeks', 'eyes'] as const;
export type MakeupRegion = (typeof MAKEUP_REGIONS)[number];

export interface MakeupLayer {
  /** sRGB hex (#rrggbb). */
  color: string;
  /** 0 = none, 1 = full. */
  amount: number;
}

export type MakeupParams = Readonly<Record<MakeupRegion, Readonly<MakeupLayer>>>;

/** The document field (CharacterEntity.makeup): regions left out are the defaults (amount 0). */
export type CharacterMakeup = Partial<Record<MakeupRegion, MakeupLayer>>;

const layer = (color: string): Readonly<MakeupLayer> => Object.freeze({ color, amount: 0 });

/** No makeup: amounts 0 with a red lipstick, a rose blush and a violet eyeshadow ready. */
export const DEFAULT_MAKEUP: MakeupParams = Object.freeze({ lips: layer('#b0203a'), cheeks: layer('#e07a86'), eyes: layer('#7a5a9a') });

/** Timeline param ids of the keyframeable amounts (linear). */
export const MAKEUP_PARAM_IDS: Readonly<Record<MakeupRegion, string>> = {
  lips: 'character.makeup.lips', cheeks: 'character.makeup.cheeks', eyes: 'character.makeup.eyes',
};

/** Shader strengths at amount 1 (a little skin always shows through). */
export const MAKEUP_STRENGTH: Readonly<Record<MakeupRegion, number>> = { lips: 0.92, cheeks: 0.55, eyes: 0.8 };

/** Roughness taken off where the lipstick is at amount 1 (skin.ts; specular keeps the true N·L). */
export const LIP_GLOSS = 0.18;

/** Linear mean of the neutral skin texture (0.8 sRGB, sstex.py SKIN_MEAN): the detail is the texel over it. */
export const SKIN_MEAN_LINEAR = 0.6038;

const HEX = /^#[0-9a-fA-F]{6}$/;

export const clampAmount = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

const memo = new WeakMap<object, MakeupParams>();

/**
 * A character's makeup with defaults and clamping: absent = DEFAULT_MAKEUP (the same object), otherwise one object
 * per document value (memoised, so the per-frame call allocates nothing while the value is unchanged).
 */
export function makeupParams(raw: CharacterMakeup | undefined): MakeupParams {
  if (!raw) return DEFAULT_MAKEUP;
  const known = memo.get(raw);
  if (known) return known;
  const pick = (region: MakeupRegion): MakeupLayer => {
    const value = raw[region];
    const fallback = DEFAULT_MAKEUP[region];
    return {
      color: typeof value?.color === 'string' && HEX.test(value.color) ? value.color.toLowerCase() : fallback.color,
      amount: clampAmount(value?.amount, 0),
    };
  };
  const out: MakeupParams = { lips: pick('lips'), cheeks: pick('cheeks'), eyes: pick('eyes') };
  memo.set(raw, out);
  return out;
}

/**
 * Template helper: keys for one region's amount, `from` at `start` to `to` at `end` (linear, clamped 0–1), e.g. over the
 * seconds a lipstick is at the mouth. Before the first key the amount is `from`, after the last it holds `to`; strokes
 * chain as `[...makeupRamp(20, 21, 0, 0.5), ...makeupRamp(22, 23, 0.5, 1)]`.
 */
export function makeupRamp(start: number, end: number, from = 0, to = 1): Keyframe<number>[] {
  return [
    { t: start, value: clampAmount(from), easing: 'linear' },
    { t: Math.max(end, start + 1 / 30), value: clampAmount(to), easing: 'linear' },
  ];
}

/** True when any region has a non-zero amount (the shader branch and the mask load). */
export const hasMakeup = (m: MakeupParams): boolean => MAKEUP_REGIONS.some((r) => m[r].amount > 0);

export type Rgb = [number, number, number];
export type Rgba = [number, number, number, number];

/** sRGB hex → linear rgb (three's ColorManagement conversion for hex input). */
export function hexToLinear(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [c((n >> 16) & 255), c((n >> 8) & 255), c(n & 255)];
}

export interface MakeupUniformValues {
  on: boolean;
  /** Linear rgb + amount (rgb replaces the tone). */
  lips: Rgba;
  /** Blush multiplier (linear rgb over its brightest channel) + amount. */
  cheeks: Rgba;
  /** Linear rgb + amount (rgb replaces the tone). */
  eyes: Rgba;
}

/** The uniform values of a makeup (the shader multiplies each amount by MAKEUP_STRENGTH). Pure. */
export function makeupUniformValues(m: MakeupParams): MakeupUniformValues {
  const lips = hexToLinear(m.lips.color);
  const blush = hexToLinear(m.cheeks.color);
  const peak = Math.max(blush[0], blush[1], blush[2], 1e-4);
  const eyes = hexToLinear(m.eyes.color);
  return {
    on: hasMakeup(m),
    lips: [...lips, m.lips.amount],
    cheeks: [blush[0] / peak, blush[1] / peak, blush[2] / peak, m.cheeks.amount],
    eyes: [...eyes, m.eyes.amount],
  };
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * CPU reference of the shader's makeup step (tint.ts): `color` is the albedo after the face swap, age and stubble,
 * `texel` the sampled skin texture (linear rgb), `mask` the makeup mask (r lips, g cheeks, b lids). With no makeup on
 * it returns `color` itself (the exact identity the uniform flag gives the shader).
 */
export function applyMakeup(color: Rgb, texel: Rgb, mask: Rgb, u: MakeupUniformValues): Rgb {
  if (!u.on) return color;
  const detail = Math.min(1.6, Math.max(0, (0.2126 * texel[0] + 0.7152 * texel[1] + 0.0722 * texel[2]) / SKIN_MEAN_LINEAR));
  const wl = mask[0] * u.lips[3] * MAKEUP_STRENGTH.lips;
  const wc = mask[1] * u.cheeks[3] * MAKEUP_STRENGTH.cheeks;
  const we = mask[2] * u.eyes[3] * MAKEUP_STRENGTH.eyes;
  const out = color.map((c, i) => {
    let v = mix(c, u.lips[i]! * detail, wl);
    v *= mix(1, u.cheeks[i]!, wc);
    return mix(v, u.eyes[i]! * detail, we);
  });
  return [out[0]!, out[1]!, out[2]!];
}

/** The makeup step of the skin tint fragment shader (inside `#ifdef USE_MAP`, after the stubble and buzz cut). */
export const MAKEUP_GLSL = /* glsl */ `
	if ( ssMakeupOn > 0.5 ) {
		vec2 ssMkUv = ( vMapUv - ssMakeupRect.xy ) / ( ssMakeupRect.zw - ssMakeupRect.xy );
		vec2 ssMkIn = step( vec2( 0.0 ), ssMkUv ) * step( ssMkUv, vec2( 1.0 ) );
		vec3 ssMk = texture2D( ssMakeupMap, clamp( ssMkUv, 0.0, 1.0 ) ).rgb * ( ssMkIn.x * ssMkIn.y );
		float ssMkDetail = clamp( dot( sampledDiffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) / ${SKIN_MEAN_LINEAR.toFixed(4)}, 0.0, 1.6 );
		diffuseColor.rgb = mix( diffuseColor.rgb, ssLips.rgb * ssMkDetail, ssMk.r * ssLips.a * ${MAKEUP_STRENGTH.lips.toFixed(2)} );
		diffuseColor.rgb *= mix( vec3( 1.0 ), ssCheeks.rgb, ssMk.g * ssCheeks.a * ${MAKEUP_STRENGTH.cheeks.toFixed(2)} );
		diffuseColor.rgb = mix( diffuseColor.rgb, ssLids.rgb * ssMkDetail, ssMk.b * ssLids.a * ${MAKEUP_STRENGTH.eyes.toFixed(2)} );
#ifdef SS_LIP_GLOSS
		ssLipGloss = ssMk.r * ssLips.a;
#endif
	}`;

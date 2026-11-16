// The Fit layer (SPEC §43.1, QR1): settings of the adaptive sitting and lying refinement, stored per character
// (`CharacterEntity.fit`, absent = the defaults: on, full amount, Auto). The layer itself is derived every frame from
// the clip pose, the attachment and the support under it (viewport/fit/applyFit.ts), so it is a pure function of the
// document and the scene time; CLIP1's Contact fix runs after it. The leg mode is keyframeable as a step param and a
// keyed change blends over MODE_BLEND_S. Pure.

/**
 * Leg arrangement override (Placement → Fit). Auto picks by seat height and leg length (legs.ts). Follow-up #64:
 * 'kneeling' (appended, so keyed modes keep their indices) puts the knees down on the support and the shins back along
 * it; on a character the knees go outside the base (a rider on all fours over a half-lying man). 'crouching' (also
 * follow-up #64, appended): on the toes, the toes under the hips and the knees bent forward and out, off the surface.
 */
export const FIT_MODES = ['auto', 'feet-down', 'knees-up', 'legs-straight', 'cross-legged', 'dangling', 'kneeling', 'crouching'] as const;
export type FitMode = (typeof FIT_MODES)[number];
/** A resolved leg mode (never Auto). */
export type LegMode = Exclude<FitMode, 'auto'>;

export const FIT_MODE_LABELS: Record<FitMode, string> = {
  auto: 'Auto',
  'feet-down': 'Feet down',
  'knees-up': 'Knees up',
  'legs-straight': 'Legs straight',
  'cross-legged': 'Cross-legged',
  dangling: 'Dangling',
  kneeling: 'Kneeling',
  crouching: 'Crouching',
};

/** Where the hands go. Auto: armrests in reach, else the lap / knees / seat (sitting), by support width (lying). */
export const FIT_ARMS = ['auto', 'rests', 'lap', 'sides', 'chest', 'behind-head', 'off'] as const;
export type FitArms = (typeof FIT_ARMS)[number];

export const FIT_ARMS_LABELS: Record<FitArms, string> = {
  auto: 'Auto',
  rests: 'On the armrests',
  lap: 'On the lap',
  sides: 'By the sides',
  chest: 'On the chest',
  'behind-head': 'Behind the head',
  off: 'As animated',
};

export interface FitSettings {
  enabled: boolean;
  /** 0–1: scales every fit correction. */
  amount: number;
  mode: FitMode;
  /** 0–1: rounds the back forward (sitting). */
  slouch: number;
  arms: FitArms;
}

export const DEFAULT_FIT: Readonly<FitSettings> = { enabled: true, amount: 1, mode: 'auto', slouch: 0, arms: 'auto' };

/** Timeline param ids (animation/timeline/params.ts). */
export const FIT_PARAM_IDS = { amount: 'character.fit.amount', mode: 'character.fit.mode', slouch: 'character.fit.slouch' } as const;

/** A keyed mode change crossfades over this long, starting at the key (s). */
export const MODE_BLEND_S = 0.5;

const unit = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

export function isFitMode(v: unknown): v is FitMode {
  return typeof v === 'string' && (FIT_MODES as readonly string[]).includes(v);
}

export function isFitArms(v: unknown): v is FitArms {
  return typeof v === 'string' && (FIT_ARMS as readonly string[]).includes(v);
}

/** The settings of a character (defaults where absent or invalid). */
export function fitOf(entity: { fit?: Partial<FitSettings> | undefined }): FitSettings {
  const f = entity.fit;
  if (!f) return { ...DEFAULT_FIT };
  return {
    enabled: typeof f.enabled === 'boolean' ? f.enabled : DEFAULT_FIT.enabled,
    amount: unit(f.amount, DEFAULT_FIT.amount),
    mode: isFitMode(f.mode) ? f.mode : DEFAULT_FIT.mode,
    slouch: unit(f.slouch, DEFAULT_FIT.slouch),
    arms: isFitArms(f.arms) ? f.arms : DEFAULT_FIT.arms,
  };
}

/** Merges a partial change into settings, clamped. */
export function mergeFit(current: FitSettings, change: Partial<FitSettings>): FitSettings {
  return fitOf({ fit: { ...current, ...change } });
}

/** The mode as a number for the step-interpolated timeline param (its index in FIT_MODES). */
export function modeIndex(mode: FitMode): number {
  return FIT_MODES.indexOf(mode);
}

export function modeFromIndex(value: number): FitMode {
  const i = Math.round(value);
  return FIT_MODES[Math.min(FIT_MODES.length - 1, Math.max(0, i))] ?? 'auto';
}

export interface ModeBlend {
  from: FitMode;
  to: FitMode;
  /** 0 = all `from`, 1 = all `to`. */
  w: number;
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * The mode at scene time t from its step keys: after a key the previous value crossfades into the new one over
 * MODE_BLEND_S (smoothstep). Without keys, `fallback` (the stored mode) all the way.
 */
export function modeBlendAt(keys: ReadonlyArray<{ t: number; value: number }> | undefined, t: number, fallback: FitMode): ModeBlend {
  if (!keys || keys.length === 0) return { from: fallback, to: fallback, w: 1 };
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  let i = -1;
  for (let k = 0; k < sorted.length; k++) if ((sorted[k]?.t ?? Infinity) <= t) i = k;
  if (i < 0) {
    const first = modeFromIndex(sorted[0]?.value ?? 0);
    return { from: first, to: first, w: 1 };
  }
  const key = sorted[i];
  const prev = sorted[i - 1];
  const to = modeFromIndex(key?.value ?? 0);
  if (!prev || !key) return { from: to, to, w: 1 };
  const from = modeFromIndex(prev.value);
  if (from === to) return { from: to, to, w: 1 };
  return { from, to, w: smooth((t - key.t) / MODE_BLEND_S) };
}

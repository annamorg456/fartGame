// QR6 (SPEC §43.6): fart performance styles. A fart event is performed, not just emitted: the body braces, lifts a
// leg or a cheek, strains and relaxes in time with it. Seven styles (Sneaky, Proud, Strained, Surprised, Relieved,
// Squeaker, Blame), the per-event settings (on by default; style, amount, take, aftermath) and the automatic pick by
// preset, strength and situation. Pure data and functions.
import { hash01 } from '../../particles/hash.ts';

export const FART_STYLES = ['sneaky', 'proud', 'strained', 'surprised', 'relieved', 'squeaker', 'blame'] as const;
export type FartStyle = (typeof FART_STYLES)[number];
export type FartStyleChoice = 'auto' | FartStyle;

export const FART_STYLE_LABELS: Readonly<Record<FartStyle, string>> = {
  sneaky: 'Sneaky', proud: 'Proud', strained: 'Strained', surprised: 'Surprised', relieved: 'Relieved', squeaker: 'Squeaker', blame: 'Blame',
};

export const FART_STYLE_HINTS: Readonly<Record<FartStyle, string>> = {
  sneaky: 'Freezes, eyes dart, a tiny lean',
  proud: 'Leg lift, hands on hips, a grin',
  strained: 'A slight crouch, fists, strain then relief',
  surprised: 'A jolt, hands to the backside, looks back',
  relieved: 'Eyes close, an exhale, shoulders drop',
  squeaker: 'Rises on tiptoe, winces',
  blame: 'Looks around and points at the nearest other character',
};

/** Pose families the performance adapts to (from the attachment or the base clip at the event). */
export const POSE_FAMILIES = ['stand', 'sit', 'lie_back', 'lie_front', 'lie_side', 'kneel', 'box'] as const;
export type PoseFamily = (typeof POSE_FAMILIES)[number];

export const POSE_FAMILY_LABELS: Readonly<Record<PoseFamily, string>> = {
  stand: 'Standing', sit: 'Seated', lie_back: 'Lying on the back', lie_front: 'Lying on the front', lie_side: 'Lying on the side',
  kneel: 'Kneeling', box: 'Inside a box',
};

/** The beat after the release. */
export const AFTERMATHS = ['fan', 'waft', 'smug', 'whistle'] as const;
export type Aftermath = (typeof AFTERMATHS)[number];
export type AftermathChoice = 'auto' | 'none' | Aftermath;

export const AFTERMATH_LABELS: Readonly<Record<Aftermath, string>> = {
  fan: 'Fans the air behind', waft: 'Wafts it toward someone', smug: 'Crosses arms smugly', whistle: 'Whistles innocently',
};

/** Per-event settings (`SceneEvent.performance`; absent = on, Auto, amount 1, take 0, Auto aftermath). */
export interface PerformanceSettings {
  enabled: boolean;
  style: FartStyleChoice;
  /** 0–2: scales every angle and the gestures (the strength of the fart scales it further). */
  amount: number;
  /** Reroll: another take (a different side, aftermath, timing and, on Auto, possibly style). */
  take: number;
  aftermath: AftermathChoice;
}

export const DEFAULT_PERFORMANCE: PerformanceSettings = { enabled: true, style: 'auto', amount: 1, take: 0, aftermath: 'auto' };
export const AMOUNT_RANGE = [0, 2] as const;

const STYLE_CHOICES: readonly string[] = ['auto', ...FART_STYLES];
const AFTER_CHOICES: readonly string[] = ['auto', 'none', ...AFTERMATHS];

/** The stored form: only values that differ from the defaults (undefined = all defaults). */
export type StoredPerformance = Partial<PerformanceSettings>;

/** Settings of an event (absent fields = the defaults). */
export function performanceOf(event: { performance?: StoredPerformance | undefined }): PerformanceSettings {
  const p = event.performance ?? {};
  return {
    enabled: p.enabled !== false,
    style: p.style && STYLE_CHOICES.includes(p.style) ? p.style : 'auto',
    amount: typeof p.amount === 'number' && Number.isFinite(p.amount) ? Math.min(AMOUNT_RANGE[1], Math.max(AMOUNT_RANGE[0], p.amount)) : 1,
    take: typeof p.take === 'number' && Number.isFinite(p.take) ? Math.max(0, Math.floor(p.take)) : 0,
    aftermath: p.aftermath && AFTER_CHOICES.includes(p.aftermath) ? p.aftermath : 'auto',
  };
}

/** Settings → the stored form (writing the defaults removes them). */
export function storedPerformance(settings: Partial<PerformanceSettings>): StoredPerformance | undefined {
  const s = performanceOf({ performance: settings });
  const out: StoredPerformance = {};
  if (!s.enabled) out.enabled = false;
  if (s.style !== 'auto') out.style = s.style;
  if (Math.abs(s.amount - 1) > 1e-6) out.amount = Math.round(s.amount * 100) / 100;
  if (s.take !== 0) out.take = s.take;
  if (s.aftermath !== 'auto') out.aftermath = s.aftermath;
  return Object.keys(out).length ? out : undefined;
}

/** What the automatic pick reads from the event and the scene. */
export interface StyleInput {
  presetId: string;
  /** The shaped amount of gas (size × strength × …; 1 = the preset as is). */
  gas: number;
  /** Emission: a burst, or the intensity curve of a timed fart. */
  curve: 'burst' | 'steady' | 'buildUp' | 'fadeOut' | 'sputter';
  /** Seconds the gas comes out. */
  duration: number;
  /** Another character is near enough to blame (or waft at). */
  someoneNear: boolean;
  family: PoseFamily;
  seed: number;
  take: number;
}

type Weights = Partial<Record<FartStyle, number>>;

function weightedStyle(weights: Weights, u: number): FartStyle {
  const list = FART_STYLES.filter((s) => (weights[s] ?? 0) > 0);
  const total = list.reduce((sum, s) => sum + (weights[s] ?? 0), 0);
  let x = u * total;
  for (const s of list) {
    x -= weights[s] ?? 0;
    if (x < 0) return s;
  }
  return list[list.length - 1] ?? 'relieved';
}

/**
 * The automatic style: silent but deadly → Sneaky (Blame now and then when someone is near); a big cloud → Proud or
 * Strained; a sputter → Strained or Surprised; a small puff → Squeaker or Sneaky; a long trail → Relieved or Proud;
 * otherwise a seeded pick (Blame only with someone near). Take 0 is the most typical style; rerolls pick again.
 */
export function autoStyle(input: StyleInput): FartStyle {
  const near = input.someoneNear ? 1 : 0;
  let weights: Weights;
  if (input.presetId === 'silent-deadly') weights = { sneaky: 5, blame: 2 * near, relieved: 1 };
  else if (input.presetId === 'big-cloud' || input.gas >= 2) weights = { proud: 3, strained: 3, relieved: 1, blame: near };
  else if (input.curve === 'sputter') weights = { strained: 3, surprised: 2, squeaker: 1 };
  else if (input.gas <= 0.55) weights = { squeaker: 3, sneaky: 2, surprised: 1 };
  else if (input.presetId === 'trail' || input.duration >= 2.5) weights = { relieved: 3, proud: 2, strained: 1 };
  else weights = { surprised: 3, relieved: 3, proud: 3, sneaky: 1, squeaker: 1, blame: 2 * near };
  // Lying on the front cannot point well: Blame turns into Sneaky there.
  if (input.family === 'lie_front' && weights.blame) {
    weights = { ...weights, sneaky: (weights.sneaky ?? 0) + weights.blame, blame: 0 };
  }
  if (input.take === 0) {
    // The first take is a typical style: a seeded pick among the heaviest ones.
    const max = Math.max(...FART_STYLES.map((s) => weights[s] ?? 0));
    const top: Weights = {};
    for (const s of FART_STYLES) if ((weights[s] ?? 0) >= 0.75 * max) top[s] = 1;
    return weightedStyle(top, hash01(input.seed, 0, 71));
  }
  return weightedStyle(weights, hash01(input.seed, input.take, 71));
}

/** Aftermath pools per style (weights). Lying and box families have no room to fan or waft. */
const AFTER_POOLS: Readonly<Record<FartStyle, Partial<Record<Aftermath, number>>>> = {
  sneaky: { whistle: 3, smug: 1, fan: 1 },
  proud: { smug: 3, waft: 3, fan: 1 },
  strained: { fan: 3, smug: 1, whistle: 1 },
  surprised: { fan: 3, whistle: 2 },
  relieved: { smug: 2, fan: 2, whistle: 1 },
  squeaker: { whistle: 3, fan: 2 },
  blame: { whistle: 3, smug: 2 },
};

/** Aftermaths a pose family can play. */
export function familyAftermaths(family: PoseFamily): readonly Aftermath[] {
  switch (family) {
    case 'stand': case 'kneel': return AFTERMATHS;
    case 'sit': return ['fan', 'waft', 'smug', 'whistle'];
    case 'lie_back': case 'lie_side': return ['smug', 'whistle'];
    case 'lie_front': return ['whistle'];
    case 'box': return ['whistle', 'smug'];
  }
}

/** The aftermath beat: the chosen one when the family allows it, else a seeded pick from the style's pool. */
export function chooseAftermath(choice: AftermathChoice, style: FartStyle, family: PoseFamily, o: {
  someoneNear: boolean; seed: number; take: number;
}): Aftermath | null {
  if (choice === 'none') return null;
  const allowed = familyAftermaths(family).filter((a) => a !== 'waft' || o.someoneNear);
  if (choice !== 'auto') return allowed.includes(choice) ? choice : allowed[0] ?? null;
  const pool = AFTER_POOLS[style];
  const list = allowed.filter((a) => (pool[a] ?? 0) > 0);
  if (!list.length) return allowed[0] ?? null;
  const total = list.reduce((s, a) => s + (pool[a] ?? 0), 0);
  let x = hash01(o.seed, o.take, 73) * total;
  for (const a of list) {
    x -= pool[a] ?? 0;
    if (x < 0) return a;
  }
  return list[list.length - 1] ?? null;
}

/** Timing of a style (seconds at amount 1): anticipation before the gas, release after it, aftermath beat. */
export interface StyleTiming {
  anticipation: number;
  release: number;
  aftermath: number;
}

export const STYLE_TIMING: Readonly<Record<FartStyle, StyleTiming>> = {
  sneaky: { anticipation: 0.25, release: 0.35, aftermath: 2 },
  proud: { anticipation: 0.4, release: 0.35, aftermath: 2.2 },
  strained: { anticipation: 0.5, release: 0.5, aftermath: 2 },
  surprised: { anticipation: 0.2, release: 0.4, aftermath: 2 },
  relieved: { anticipation: 0.45, release: 0.6, aftermath: 2 },
  squeaker: { anticipation: 0.3, release: 0.35, aftermath: 2 },
  blame: { anticipation: 0.3, release: 0.4, aftermath: 2.2 },
};

/** How strongly a preset reads (a big cloud is a bigger performance than a silent one). */
export function presetVigor(presetId: string): number {
  switch (presetId) {
    case 'big-cloud': return 1.3;
    case 'silent-deadly': return 0.65;
    case 'stink-lines': return 0.8;
    case 'trail': return 1;
    default: return 0.95;
  }
}

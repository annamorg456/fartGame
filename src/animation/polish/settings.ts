// QR3 (SPEC §43.3): the motion polish settings of a character (Properties → Motion polish), stored as
// `CharacterEntity.polish` (absent = the defaults: inertial blending, automatic transitions, anticipation and
// overlapping action at full strength, the neutral posture, turning before walking). Writing the defaults back
// removes the field. Pure.
import { POSTURE_STYLES, type PostureStyle } from './posture.ts';

export interface PolishSettings {
  /** Blocks that switch blend by inertialization (the new pose at once, the difference decaying) unless a block says otherwise. */
  inertial: boolean;
  /** Attach key changes (sit down, stand up, lie down, get up, hop on or off) get a derived transition block. */
  transitions: boolean;
  /** Counter-move before big moves and reactions, overshoot and settle after (0 = off, 1 = as tuned, up to 2). */
  anticipation: number;
  /** Overlapping action on the upper body: the head leads, arms lag, hands settle last (0–2). */
  overlap: number;
  /** Posture style: an additive pose offset plus timing and amplitude tweaks. */
  posture: PostureStyle;
  /** How strongly the posture style shows (0–1). */
  postureAmount: number;
  /** Turn toward the path before walking when it starts behind the character. */
  turnFirst: boolean;
}

export const DEFAULT_POLISH: Readonly<PolishSettings> = {
  inertial: true, transitions: true, anticipation: 1, overlap: 1, posture: 'neutral', postureAmount: 1, turnFirst: true,
};

export const POLISH_AMOUNT_RANGE = [0, 2] as const;

export function isPostureStyle(v: unknown): v is PostureStyle {
  return typeof v === 'string' && (POSTURE_STYLES as readonly string[]).includes(v);
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, fallback: number, lo: number, hi: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** The settings of a character (defaults where absent or invalid). */
export function polishOf(entity: { polish?: Partial<PolishSettings> | undefined }): PolishSettings {
  const p = entity.polish;
  if (!p) return { ...DEFAULT_POLISH };
  return {
    inertial: bool(p.inertial, DEFAULT_POLISH.inertial),
    transitions: bool(p.transitions, DEFAULT_POLISH.transitions),
    anticipation: num(p.anticipation, DEFAULT_POLISH.anticipation, POLISH_AMOUNT_RANGE[0], POLISH_AMOUNT_RANGE[1]),
    overlap: num(p.overlap, DEFAULT_POLISH.overlap, POLISH_AMOUNT_RANGE[0], POLISH_AMOUNT_RANGE[1]),
    posture: isPostureStyle(p.posture) ? p.posture : DEFAULT_POLISH.posture,
    postureAmount: num(p.postureAmount, DEFAULT_POLISH.postureAmount, 0, 1),
    turnFirst: bool(p.turnFirst, DEFAULT_POLISH.turnFirst),
  };
}

/** Settings with a partial change applied. */
export function mergePolish(current: PolishSettings, change: Partial<PolishSettings>): PolishSettings {
  return polishOf({ polish: { ...current, ...change } });
}

export function isDefaultPolish(p: PolishSettings): boolean {
  return (Object.keys(DEFAULT_POLISH) as Array<keyof PolishSettings>).every((k) => p[k] === DEFAULT_POLISH[k]);
}

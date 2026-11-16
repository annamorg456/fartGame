// QR2 (SPEC §43.2): the feet and hands refinement settings of a character (Properties → Feet and hands), stored as
// `CharacterEntity.limbs` (absent = the defaults: everything on, hands Auto, no keyed rests). Feet: foot locking,
// turn and stop steps, ground fit; walks: cycle matched to the path speed; hands: resting on what is near with the
// wrist on the surface; fingers: the relax floor, fitted grips and the per-hand pose. Writing the defaults back
// removes the field. Pure.
import { HAND_POSES, type HandPoseId } from './hands/fingers.ts';
import { type HandRestKey, type HandSide, isHandRestPart } from './hands/targets.ts';

export type HandPoseChoice = 'auto' | HandPoseId;
export const HAND_POSE_CHOICES: readonly HandPoseChoice[] = ['auto', ...HAND_POSES];

export interface LimbSettings {
  /** Feet stay planted (locking, turn and stop steps) and follow the ground. */
  feet: boolean;
  /** Walk cycles follow the path speed. */
  speedMatch: boolean;
  /** Resting hands find armrests, knees, table edges (and keyed shoulders) and lie on them. */
  hands: boolean;
  /** Natural fingers: never ramrod straight, fitted grips, the hand poses. */
  fingers: boolean;
  /** Per-hand pose override (Auto = what the clip, the grip and the surface say). */
  handPose: Record<HandSide, HandPoseChoice>;
  /** Keyed hand rests on other characters' shoulders or (follow-up #45) a named part of their body (step keys, sorted by time). */
  rests: HandRestKey[];
}

export const DEFAULT_LIMBS: Readonly<LimbSettings> = {
  feet: true, speedMatch: true, hands: true, fingers: true, handPose: { l: 'auto', r: 'auto' }, rests: [],
};

export function isHandPoseChoice(v: unknown): v is HandPoseChoice {
  return typeof v === 'string' && (HAND_POSE_CHOICES as readonly string[]).includes(v);
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function cleanRests(v: unknown): HandRestKey[] {
  if (!Array.isArray(v)) return [];
  const out: HandRestKey[] = [];
  for (const k of v as Array<Partial<HandRestKey>>) {
    if (!k || typeof k.t !== 'number' || !Number.isFinite(k.t) || (k.hand !== 'l' && k.hand !== 'r')) continue;
    // Follow-up #45 (SPEC §49.3): a known body part stays with the key; without one it is the shoulder.
    const target = k.target && typeof k.target.id === 'string' && (k.target.side === 'l' || k.target.side === 'r')
      ? { id: k.target.id, side: k.target.side, ...(isHandRestPart(k.target.part) ? { part: k.target.part } : {}) } : null;
    out.push({ t: Math.max(0, k.t), hand: k.hand, target });
  }
  return out.sort((a, b) => a.t - b.t || a.hand.localeCompare(b.hand));
}

/** The settings of a character (defaults where absent or invalid). */
export function limbsOf(entity: { limbs?: Partial<LimbSettings> | undefined }): LimbSettings {
  const l = entity.limbs;
  if (!l) return { ...DEFAULT_LIMBS, handPose: { ...DEFAULT_LIMBS.handPose }, rests: [] };
  return {
    feet: bool(l.feet, DEFAULT_LIMBS.feet),
    speedMatch: bool(l.speedMatch, DEFAULT_LIMBS.speedMatch),
    hands: bool(l.hands, DEFAULT_LIMBS.hands),
    fingers: bool(l.fingers, DEFAULT_LIMBS.fingers),
    handPose: {
      l: isHandPoseChoice(l.handPose?.l) ? l.handPose.l : 'auto',
      r: isHandPoseChoice(l.handPose?.r) ? l.handPose.r : 'auto',
    },
    rests: cleanRests(l.rests),
  };
}

/** Settings with a partial change applied. */
export function mergeLimbs(current: LimbSettings, change: Partial<LimbSettings>): LimbSettings {
  return limbsOf({ limbs: { ...current, ...change, handPose: { ...current.handPose, ...change.handPose } } });
}

export function isDefaultLimbs(l: LimbSettings): boolean {
  return l.feet === DEFAULT_LIMBS.feet && l.speedMatch === DEFAULT_LIMBS.speedMatch && l.hands === DEFAULT_LIMBS.hands
    && l.fingers === DEFAULT_LIMBS.fingers && l.handPose.l === 'auto' && l.handPose.r === 'auto' && l.rests.length === 0;
}

/** The rests with a key set at `t` for `hand` (replacing a key within half a frame), or removed when `target` is undefined. */
export function withRestKey(rests: readonly HandRestKey[], t: number, hand: HandSide, target: HandRestKey['target'] | undefined): HandRestKey[] {
  const kept = rests.filter((k) => !(k.hand === hand && Math.abs(k.t - t) < 1 / 60));
  if (target !== undefined) kept.push({ t, hand, target });
  return cleanRests(kept);
}

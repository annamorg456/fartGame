// The leash (SPEC §49.4, follow-up #45): a prank prop of kind 'leash' whose prop is the handle (a webbing loop with a
// swivel snap, `prop.leash_handle`). It is worn on a character's wrists (holder socket 'wrists': two cuffs joined by a
// short link rope, drawn at runtime) and its lead runs from the link's middle to the handle. Where the handle is over
// time are step keys like the gas mask hose end's (gasMask/model.ts): a hand of any character, a point on a prop or
// furniture (a bed leg, the headboard), or free (the handle's own keyable transform). Pure data: no React, no three.js.
import {
  dropMissingTargets, END_MOVE, type EndSample, type HoseEndKey, type HoseTarget, sampleEnd, sortKeys, type Vec3, withKey,
} from '../gasMask/model.ts';

type Id = string;

/** Lead length range and default (m): the rope from the cuff link to the handle. */
export const LEASH_LENGTH_RANGE = [0.3, 3] as const;
export const DEFAULT_LEASH_LENGTH = 1.2;
/** Link length range and default (m): the short rope between the two cuffs. */
export const LEASH_LINK_RANGE = [0.06, 0.4] as const;
export const DEFAULT_LEASH_LINK = 0.16;
/** Seconds the handle takes from one target to the next after a key (as the hose end). */
export const LEASH_MOVE = END_MOVE;

/** The leash's settings (prank kind 'leash'). */
export interface LeashSettings {
  /** Lead length (m): it sags below this distance and is pulled straight past it. */
  length: number;
  /** Cuff to cuff (m). */
  linkLength: number;
  /** Where the handle is from each key on (sorted; the first holds from t = 0; empty = free). */
  keys: HoseEndKey[];
}

/** Hands offered for the handle (the offset is a handle-local nudge, m; the grip frame does the placing). */
export const LEASH_BONES: ReadonlyArray<{ bone: string; label: string; offset: Vec3 }> = [
  { bone: 'hand_r', label: 'Right hand', offset: [0, 0, 0] },
  { bone: 'hand_l', label: 'Left hand', offset: [0, 0, 0] },
];

/** True for a bone target on a hand (the handle sits in that hand's fist). */
export const isHandTarget = (target: HoseTarget): target is Extract<HoseTarget, { type: 'bone' }> =>
  target.type === 'bone' && (target.bone === 'hand_r' || target.bone === 'hand_l');

/** The handle in `characterId`'s hand (right by default). */
export function handTarget(characterId: Id, bone: 'hand_r' | 'hand_l' = 'hand_r'): HoseTarget {
  return { type: 'bone', characterId, bone, offset: [0, 0, 0] };
}

const clamp = (v: number, lo: number, hi: number, fallback: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
export const clampLeashLength = (v: number): number => clamp(v, LEASH_LENGTH_RANGE[0], LEASH_LENGTH_RANGE[1], DEFAULT_LEASH_LENGTH);
export const clampLinkLength = (v: number): number => clamp(v, LEASH_LINK_RANGE[0], LEASH_LINK_RANGE[1], DEFAULT_LEASH_LINK);

/** Fresh settings with the handle at `keys` (default: free). */
export function defaultLeash(keys: readonly HoseEndKey[] = []): LeashSettings {
  return { length: DEFAULT_LEASH_LENGTH, linkLength: DEFAULT_LEASH_LINK, keys: sortKeys(keys) };
}

/** Where the handle is at scene time t (step keys with a smooth move after each change). */
export const sampleHandle = (keys: readonly HoseEndKey[], t: number): EndSample => sampleEnd(keys, t, LEASH_MOVE);

/** Sets (or replaces) the handle key at `t`; a key at the very start of a one-key list replaces the first key. */
export function withHandleKey(keys: readonly HoseEndKey[], t: number, target: HoseTarget): HoseEndKey[] {
  return withKey(keys, keys.length <= 1 && t < 1 / 60 ? 0 : t, target);
}

/** The hands holding the handle at time t (both while it moves from one hand to another): `${characterId}:${bone}`. */
export function holdingHands(sample: EndSample): string[] {
  const out: string[] = [];
  if (isHandTarget(sample.target)) out.push(`${sample.target.characterId}:${sample.target.bone}`);
  if (sample.from && isHandTarget(sample.from)) out.push(`${sample.from.characterId}:${sample.from.bone}`);
  return out;
}

/** Hands that hold the handle at any time (the grip input): character id → the hands. */
export function leashGripHands(keys: readonly HoseEndKey[]): Map<Id, Set<'l' | 'r'>> {
  const out = new Map<Id, Set<'l' | 'r'>>();
  for (const k of keys) {
    if (!isHandTarget(k.target)) continue;
    const set = out.get(k.target.characterId) ?? new Set<'l' | 'r'>();
    set.add(k.target.bone === 'hand_l' ? 'l' : 'r');
    out.set(k.target.characterId, set);
  }
  return out;
}

/** Keys whose character or object is gone become free keys (they keep their times). */
export const dropMissingLeashTargets = (keys: readonly HoseEndKey[], exists: (id: Id) => boolean): HoseEndKey[] => dropMissingTargets(keys, exists);

/** Normalised keys for a leash prop: sorted, one per time, and none on a missing item or on the leash itself. */
export function cleanLeashKeys(keys: readonly HoseEndKey[], exists: (id: Id) => boolean, self: Id): HoseEndKey[] {
  return sortKeys(keys).filter((k) => {
    const ref = k.target.type === 'bone' ? k.target.characterId : k.target.type === 'object' ? k.target.id : null;
    return !ref || (exists(ref) && ref !== self);
  });
}

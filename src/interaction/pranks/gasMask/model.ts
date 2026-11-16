// Gas mask with a movable hose (SPEC §23.8, P7): the data of the mask (a prank prop of kind 'gasmask' worn on the new
// `face` socket) and of its hose's free end (a prank prop of kind 'hoseend', parented to the mask). The free end goes
// where its step keys say: a character's bone (hips, a hand…), a point on a prop or furniture, or free in the world
// (the end prop's own transform, keyable). Between two keys the end moves smoothly from the old target to the new one.
// Pure data and sampling: no React, no scene graph.
type Id = string;
export type Vec3 = [number, number, number];

/** Hose length range and default (m). */
export const HOSE_LENGTH_RANGE = [0.4, 3] as const;
export const DEFAULT_HOSE_LENGTH = 1.2;
/** Speed of the gas along the hose (m/s): transit = length ÷ speed. */
export const HOSE_SPEED_RANGE = [0.2, 3] as const;
export const DEFAULT_HOSE_SPEED = 0.8;
/** Seconds a free end takes to move from one target to the next at an attach key. */
export const END_MOVE = 0.5;
/** Fit range: offsets (m, in the head's bind space) and size factor. */
export const FIT_OFFSET_RANGE = [-0.04, 0.04] as const;
export const FIT_SCALE_RANGE = [0.85, 1.2] as const;

/** Where the free end of the hose is attached. */
export type HoseTarget =
  /** A bone of a character, `offset` in the character's space (hips: behind the pelvis). */
  | { type: 'bone'; characterId: Id; bone: string; offset: Vec3 }
  /** A point on a prop or furniture (`offset` in its local space). */
  | { type: 'object'; id: Id; offset: Vec3 }
  /** Free in the world: the end prop's own transform (keyable with transform keys). */
  | { type: 'free' };

/** A step key of the free end: from `t` on, the end goes to `target`. */
export interface HoseEndKey {
  t: number;
  target: HoseTarget;
}

/** The free end's settings (prank kind 'hoseend'). */
export interface HoseEndSettings {
  /** The mask the hose belongs to. */
  maskId: Id;
  /** Sorted by time; the first key holds from t = 0. Empty = free. */
  keys: HoseEndKey[];
}

export interface MaskFit {
  /** Up/down and forward/back nudges (m, head bind space). */
  up: number;
  forward: number;
  /** Size factor. */
  scale: number;
}

/** The mask's settings (prank kind 'gasmask'). */
export interface GasMaskSettings {
  /** The hose's free end prop (null when it was deleted: the hose hangs from the port). */
  endId: Id | null;
  hoseLength: number;
  /** m/s along the hose. */
  speed: number;
  /** See-through hose (the puffs show inside it) instead of the bulge only. */
  translucent: boolean;
  /** Scene time the wearer takes the mask off (null = worn the whole time): the gas inside escapes at the face. */
  offAt: number | null;
  fit: MaskFit;
  /**
   * Follow-up #45 (SPEC §49.3): scene time the mask goes on the face (absent or null = worn from the start). Before it
   * the mask is where `carry` says and catches nothing; at it the mask moves onto the face over ON_MOVE.
   */
  onAt?: number | null;
  /** Follow-up #45: where the mask is before `onAt` (step keys: a point on an object, a hand, free = its own transform). */
  carry?: HoseEndKey[];
}

/** Follow-up #45: seconds the mask takes from where it is carried to the face at `onAt` (the take-off's mirror). */
export const ON_MOVE = 0.45;

/**
 * Follow-up #45: bones that can carry the mask. A hand holds it in its grip frame and turns with the wrist; the
 * offset is a nudge in that frame (m: x across the hand, y toward the fingers, z out of the palm).
 */
export const CARRY_BONES: ReadonlyArray<{ bone: string; label: string; offset: Vec3 }> = [
  { bone: 'hand_r', label: 'Right hand', offset: [0, 0, 0] },
  { bone: 'hand_l', label: 'Left hand', offset: [0, 0, 0] },
];

/** True while the mask is carried or on its way to the face (`onAt` set and t before it has landed). */
export const carriedAt = (m: Pick<GasMaskSettings, 'onAt'>, t: number): boolean => m.onAt != null && t < m.onAt + ON_MOVE;

export const DEFAULT_FIT: MaskFit = { up: 0, forward: 0, scale: 1 };

export function defaultGasMask(endId: Id | null): GasMaskSettings {
  return { endId, hoseLength: DEFAULT_HOSE_LENGTH, speed: DEFAULT_HOSE_SPEED, translucent: false, offAt: null, fit: { ...DEFAULT_FIT } };
}

/** Bones offered for the free end (the character's space offsets: hips = just behind the pelvis, as fart events). */
export const HOSE_BONES: ReadonlyArray<{ bone: string; label: string; offset: Vec3 }> = [
  { bone: 'pelvis', label: 'Hips (behind)', offset: [0, -0.04, -0.15] },
  { bone: 'hand_r', label: 'Right hand', offset: [0, -0.06, 0.02] },
  { bone: 'hand_l', label: 'Left hand', offset: [0, -0.06, 0.02] },
  { bone: 'spine_03', label: 'Chest', offset: [0, 0.05, 0.16] },
  { bone: 'head', label: 'Head (face)', offset: [0, 0.06, 0.16] },
];

/** Bones that count as "at the hips" for the capture rule (§23.8). */
export const HIP_BONES: ReadonlySet<string> = new Set(['pelvis', 'spine_01', 'thigh_l', 'thigh_r']);

export const hoseBoneOffset = (bone: string): Vec3 => [...(HOSE_BONES.find((b) => b.bone === bone)?.offset ?? [0, 0, 0])];

export const hipsTarget = (characterId: Id): HoseTarget => ({ type: 'bone', characterId, bone: 'pelvis', offset: hoseBoneOffset('pelvis') });

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
export const clampLength = (v: number): number => clamp(v, HOSE_LENGTH_RANGE[0], HOSE_LENGTH_RANGE[1]);
export const clampSpeed = (v: number): number => clamp(v, HOSE_SPEED_RANGE[0], HOSE_SPEED_RANGE[1]);

/** Seconds the gas takes from the free end to the mask. */
export const transitTime = (mask: Pick<GasMaskSettings, 'hoseLength' | 'speed'>): number => clampLength(mask.hoseLength) / clampSpeed(mask.speed);

/** Sorted copy of the keys (one per time: the later entry wins). */
export function sortKeys(keys: readonly HoseEndKey[]): HoseEndKey[] {
  const byT = new Map<number, HoseEndKey>();
  for (const k of keys) if (Number.isFinite(k.t)) byT.set(Math.max(0, k.t), { t: Math.max(0, k.t), target: k.target });
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

/** Sets (or replaces) the key at `t` (seconds; within half a frame counts as the same key). */
export function withKey(keys: readonly HoseEndKey[], t: number, target: HoseTarget, eps = 1 / 120): HoseEndKey[] {
  const rest = keys.filter((k) => Math.abs(k.t - t) > eps);
  return sortKeys([...rest, { t: Math.max(0, t), target }]);
}

export interface EndSample {
  /** The target now. */
  target: HoseTarget;
  /** The previous target while moving to the new one (null when settled). */
  from: HoseTarget | null;
  /** 0 → 1 smooth progress from `from` to `target`. */
  blend: number;
  /** The key's time (the move starts there). */
  since: number;
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Where the free end goes at scene time t (step keys with a smooth move after each change). */
export function sampleEnd(keys: readonly HoseEndKey[], t: number, move = END_MOVE): EndSample {
  if (!keys.length) return { target: { type: 'free' }, from: null, blend: 1, since: 0 };
  let i = 0;
  while (i + 1 < keys.length && (keys[i + 1] as HoseEndKey).t <= t) i++;
  const key = keys[i] as HoseEndKey;
  if (i === 0 || t < key.t) return { target: key.target, from: null, blend: 1, since: key.t };
  const blend = move > 0 ? smooth((t - key.t) / move) : 1;
  return { target: key.target, from: blend < 1 ? (keys[i - 1] as HoseEndKey).target : null, blend, since: key.t };
}

/** The character a target follows (bone targets), else null. */
export const targetCharacter = (target: HoseTarget): Id | null => (target.type === 'bone' ? target.characterId : null);

/** True when the end is on `characterId`'s hips at time t (the capture rule's attached case). */
export function endOnHipsOf(keys: readonly HoseEndKey[], characterId: Id, t: number): boolean {
  const s = sampleEnd(keys, t);
  return s.target.type === 'bone' && s.target.characterId === characterId && HIP_BONES.has(s.target.bone) && s.blend >= 0.999;
}

/** Drops keys whose character or object is gone (they become free keys, keeping their times). */
export function dropMissingTargets(keys: readonly HoseEndKey[], exists: (id: Id) => boolean): HoseEndKey[] {
  return keys.map((k) => {
    const id = k.target.type === 'bone' ? k.target.characterId : k.target.type === 'object' ? k.target.id : null;
    return id && !exists(id) ? { t: k.t, target: { type: 'free' } } : k;
  });
}

/** Short label of a target ("Hips of Ann", "Couch", "Free"). */
export function targetLabel(target: HoseTarget, name: (id: Id) => string | undefined): string {
  if (target.type === 'free') return 'Free in the world';
  if (target.type === 'object') return name(target.id) ?? 'Missing object';
  const bone = HOSE_BONES.find((b) => b.bone === target.bone)?.label ?? target.bone;
  return `${bone} · ${name(target.characterId) ?? 'missing'}`;
}

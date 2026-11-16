// Bone masks for ss-humanoid-v1 (SPEC §30.1, L1). The base clip runs as masked actions that partition its tracks (the
// five base parts below); the upper, head and additive layers play masked copies of their clips. Hard rule: no
// layer mask lets a `Root`, `pelvis` or leg track through, so seated and stacked characters never drift (unit-tested).
// Masked sub-clips share the source clip's track objects (the per-body pelvis rewrite reaches them) and are cached per
// (source clip, mask). Additive copies (additive.ts) clone their tracks instead.
import { AnimationClip, type KeyframeTrack, PropertyBinding } from 'three';
import type { ActionLayer } from './types.ts';

/** `lower`, `upper` and `head` partition every track (the base); the others are layer masks. */
export type BoneMask = 'lower' | 'upper' | 'head' | 'additive' | 'face';

/** Body region of a track's target. */
export type TrackRegion = 'root' | 'pelvis' | 'leg' | 'upper' | 'head' | 'morph' | 'other';

const LEG = /^(thigh|calf|foot|ball)_[lr]$/;
const UPPER = /^(spine_0[1-3]|clavicle_[lr]|upperarm_[lr]|lowerarm_[lr]|hand_[lr]|(thumb|index|middle|ring|pinky)_0[1-3]_[lr])$/;
const HEAD = /^(neck_01|head|eye_[lr])$/;

/** The mask each action layer plays through. */
export const LAYER_MASK: Readonly<Record<ActionLayer, BoneMask>> = { upper: 'upper', head: 'head', additive: 'additive' };

/** Masks that may never carry Root, pelvis or leg tracks. */
export const LAYER_MASKS: readonly BoneMask[] = ['upper', 'head', 'additive', 'face'];

/** Bone (or morph) targeted by a three.js track name such as `upperarm_l.quaternion` or `.bones[head].quaternion`. */
export function trackTarget(name: string): { bone: string; property: string } {
  try {
    const parsed = PropertyBinding.parseTrackName(name);
    const bone = parsed.objectName === 'bones' && parsed.objectIndex !== undefined ? String(parsed.objectIndex) : parsed.nodeName ?? '';
    return { bone, property: parsed.propertyName };
  } catch {
    const dot = name.lastIndexOf('.');
    return { bone: dot < 0 ? name : name.slice(0, dot), property: dot < 0 ? '' : name.slice(dot + 1) };
  }
}

/** Region of a bone name (no property). */
export function boneRegion(bone: string): Exclude<TrackRegion, 'morph'> {
  if (bone === 'Root') return 'root';
  if (bone === 'pelvis') return 'pelvis';
  if (LEG.test(bone)) return 'leg';
  if (UPPER.test(bone)) return 'upper';
  if (HEAD.test(bone)) return 'head';
  return 'other';
}

export function trackRegion(name: string): TrackRegion {
  const { bone, property } = trackTarget(name);
  if (property === 'morphTargetInfluences') return 'morph';
  return boneRegion(bone);
}

/** True when a track passes the mask (pure; the masks are unit-tested on it). */
export function trackAllowed(mask: BoneMask, name: string): boolean {
  const region = trackRegion(name);
  switch (mask) {
    case 'upper': return region === 'upper';
    case 'head': return region === 'head';
    case 'additive': return region === 'upper' || region === 'head';
    case 'face': return region === 'morph';
    // Everything the upper and head masks leave out stays in the base: Root, pelvis, legs, morphs, unknown bones.
    case 'lower': return region !== 'upper' && region !== 'head';
  }
}

/** Mask weight of a bone for override blending: which base part (lower, upper, head) owns it. */
export function basePart(bone: string): 'lower' | 'upper' | 'head' {
  const region = boneRegion(bone);
  return region === 'upper' || region === 'head' ? region : 'lower';
}

/**
 * Follow-up #44 (SPEC §30.2): the base runs as seven masked actions. `trunk` (spine) and `neck` (neck, head) stay under
 * an upper/head clip's reference delta; `armL` and `armR` give way only to clips that move that arm. Each clavicle
 * (`clavL`, `clavR`) goes with its arm: a clip moving that arm overrides it (the arm then hangs from the clip's own
 * shoulder, as authored), an idle arm's clavicle stays under the trunk delta.
 */
export type BasePart = 'lower' | 'trunk' | 'clavL' | 'clavR' | 'armL' | 'armR' | 'neck';
export const BASE_PARTS: readonly BasePart[] = ['lower', 'trunk', 'clavL', 'clavR', 'armL', 'armR', 'neck'];

const TRUNK = /^spine_0[1-3]$/;

/** The base part of a bone (unknown bones, Root, pelvis and legs are `lower`). */
export function partOf(bone: string): BasePart {
  const region = boneRegion(bone);
  if (region === 'head') return 'neck';
  if (region !== 'upper') return 'lower';
  if (TRUNK.test(bone)) return 'trunk';
  if (bone === 'clavicle_l') return 'clavL';
  if (bone === 'clavicle_r') return 'clavR';
  return bone.endsWith('_l') ? 'armL' : 'armR';
}

/** The base part of a track (morphs stay in `lower`, like the base mask). */
export function trackPart(name: string): BasePart {
  const { bone, property } = trackTarget(name);
  return property === 'morphTargetInfluences' ? 'lower' : partOf(bone);
}

const partCache = new WeakMap<AnimationClip, Map<string, AnimationClip>>();

/** Copy of a clip with the tracks of the given base parts (shares the track objects), cached per (clip, parts). */
export function partsClip(clip: AnimationClip, parts: readonly BasePart[]): AnimationClip {
  const key = BASE_PARTS.filter((p) => parts.includes(p)).join('+');
  let byKey = partCache.get(clip);
  if (!byKey) partCache.set(clip, (byKey = new Map()));
  let masked = byKey.get(key);
  if (!masked) {
    masked = new AnimationClip(`${clip.name}#${key}`, clip.duration, clip.tracks.filter((t) => parts.includes(trackPart(t.name))), clip.blendMode);
    byKey.set(key, masked);
  }
  return masked;
}

export function filterTracks<T extends Pick<KeyframeTrack, 'name'>>(tracks: readonly T[], mask: BoneMask): T[] {
  return tracks.filter((t) => trackAllowed(mask, t.name));
}

const cache = new WeakMap<AnimationClip, Map<BoneMask, AnimationClip>>();

/** Track-filtered copy of a clip (shares the track objects), cached per (clip, mask). */
export function maskClip(clip: AnimationClip, mask: BoneMask): AnimationClip {
  let byMask = cache.get(clip);
  if (!byMask) cache.set(clip, (byMask = new Map()));
  let masked = byMask.get(mask);
  if (!masked) {
    masked = new AnimationClip(`${clip.name}#${mask}`, clip.duration, filterTracks(clip.tracks, mask), clip.blendMode);
    byMask.set(mask, masked);
  }
  return masked;
}

/**
 * B17 (SPEC §30.6): the layer part of every bone of an imported rig, derived from its role map (role = our bone name →
 * the rig's bone). The pose runtime animates our proxy skeleton with the masks above and copies each role onto its
 * bone, so an imported bone follows exactly its role's part; unmapped bones keep their rest pose (lower, never moved
 * by the upper, head or additive layers).
 */
export function roleMapParts(map: Readonly<Record<string, string>>, bones: readonly string[]): Record<string, 'lower' | 'upper' | 'head'> {
  const roleOf = new Map(Object.entries(map).map(([role, bone]) => [bone, role]));
  const out: Record<string, 'lower' | 'upper' | 'head'> = {};
  for (const bone of bones) {
    const role = roleOf.get(bone);
    out[bone] = role ? basePart(role) : 'lower';
  }
  return out;
}

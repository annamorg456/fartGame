// Follow-up #44 (SPEC §30.2): what an upper or head layer clip plays against. Its trunk (spine_01–03, clavicles) and,
// on the head layer, its neck and head are a delta against the clip's authoring reference q_ref (the base frame of its
// pose file at t = 0: UAL Idle_Loop / Sitting_Idle_Loop frame 0, the rest pose, or the source family's idle for
// retargeted clips), written by cliplib per sex as `spineRef`: final = q_base · q_ref⁻¹ · q_clip. So a gesture keeps the
// base's torso (no stoop, back-lean or dive from another clip family) while its own keyed bends survive. The arms it
// moves (`activeArms`) override as before, each with its clavicle (follow-up #44 round 4: the arm hangs from the clip's
// own shoulder, so a captured base's 3–10° clavicle twist no longer swings one hand forward or back); the other arm,
// clavicle included, keeps the base's (no list, or an empty one: both override). Lying bases (and the crouch inside a
// box) take no trunk delta at all (gain 0); a moved arm's clavicle overrides there too. A clip without `spineRef` (an
// older manifest) overrides as before.
// Pure: three.js math only (composeLayers models LayeredMixer for the tests and the pose audit).
import { Quaternion } from 'three';
import type { ClipInfo } from '../../assets/manifest.ts';
import { type BasePart, partOf } from './masks.ts';

export type ArmSide = 'l' | 'r';
export type LayerSex = 'female' | 'male';

/** The clip metadata the layer mix reads (a subset of the manifest's clip info). */
export type LayerClipInfo = Partial<Pick<ClipInfo, 'posture' | 'spineRef' | 'activeArms'>>;

export const TRUNK_BONES = ['spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'clavicle_r'] as const;
export const NECK_BONES = ['neck_01', 'head'] as const;
/** Bones `spineRef` holds (missing from a clip's map = their rest rotation). */
export const REFERENCE_BONES: readonly string[] = [...TRUNK_BONES, ...NECK_BONES];

/** The crouch inside a box (posture 'kneel') keeps its folded trunk like a lying body. */
export const CROUCH_INSIDE_CLIP = 'clip.crouch_inside';

/** A layer clip resolved for one character: its full reference (null = none: it overrides) and the arms it moves. */
export interface LayerRefs {
  ref: ReadonlyMap<string, Quaternion> | null;
  arms: Readonly<Record<ArmSide, boolean>>;
}

export const NO_REFS: LayerRefs = { ref: null, arms: { l: true, r: true } };

/** Share (0–1) of an upper layer clip's trunk delta a base clip takes: 0 lying (and crouched inside a box), else 1. */
export function trunkGain(clipId: string, info: Pick<LayerClipInfo, 'posture'> | null | undefined): number {
  if (clipId === CROUCH_INSIDE_CLIP) return 0;
  return info?.posture?.startsWith('lie_') ? 0 : 1;
}

/** Rest local rotations of the reference bones from the rest world rotations (bind space) and each bone's parent. */
export function restLocals(restWorld: ReadonlyMap<string, Quaternion>, parentOf: (bone: string) => string | null): Map<string, Quaternion> {
  const out = new Map<string, Quaternion>();
  for (const bone of REFERENCE_BONES) {
    const world = restWorld.get(bone);
    const parent = parentOf(bone);
    const parentWorld = parent ? restWorld.get(parent) : undefined;
    if (world && parentWorld) out.set(bone, parentWorld.clone().invert().multiply(world).normalize());
  }
  return out;
}

/** The layer data of a clip for a sex: the manifest map completed with the rest rotations, the arms it moves (an empty list: both). */
export function layerRefs(info: LayerClipInfo | null | undefined, sex: LayerSex, restLocal: ReadonlyMap<string, Quaternion>): LayerRefs {
  const map = info?.spineRef?.[sex];
  let ref: Map<string, Quaternion> | null = null;
  if (map) {
    ref = new Map();
    for (const bone of REFERENCE_BONES) {
      const v = map[bone];
      const q = v ? new Quaternion(v[0], v[1], v[2], v[3]).normalize() : restLocal.get(bone)?.clone();
      if (q) ref.set(bone, q);
    }
  }
  const listed = info?.activeArms;
  const arms = listed?.length ? { l: listed.includes('l'), r: listed.includes('r') } : NO_REFS.arms;
  return { ref, arms };
}

/** A character's layer data per clip id (its sex, its rest rotations); clips without info yet are not cached. */
export class LayerRefCache {
  private readonly cache = new Map<string, LayerRefs>();

  constructor(private readonly sex: LayerSex, private readonly restLocal: ReadonlyMap<string, Quaternion>) {}

  of(clipId: string, info: LayerClipInfo | null | undefined): LayerRefs {
    const cached = this.cache.get(clipId);
    if (cached) return cached;
    if (!info) return NO_REFS;
    const refs = layerRefs(info, this.sex, this.restLocal);
    this.cache.set(clipId, refs);
    return refs;
  }

  /** Forgets every clip (a clip id now plays another variant). */
  clear(): void {
    this.cache.clear();
  }
}

/** How a layer clip drives one base part: overrides it, plays as a delta on it (reference) or leaves it to the base. */
export type PartMode = 'override' | 'delta' | 'none';

export function partMode(layer: 'upper' | 'head', part: BasePart, refs: LayerRefs): PartMode {
  switch (part) {
    case 'lower': return 'none';
    case 'armL': return layer === 'upper' && refs.arms.l ? 'override' : 'none';
    case 'armR': return layer === 'upper' && refs.arms.r ? 'override' : 'none';
    case 'clavL': return layer !== 'upper' ? 'none' : refs.arms.l || !refs.ref ? 'override' : 'delta';
    case 'clavR': return layer !== 'upper' ? 'none' : refs.arms.r || !refs.ref ? 'override' : 'delta';
    case 'trunk': return layer === 'upper' ? (refs.ref ? 'delta' : 'override') : 'none';
    case 'neck': return layer === 'head' ? (refs.ref ? 'delta' : 'override') : 'none';
  }
}

/** True when the base's trunk gain scales the part's weight: the spine and an idle arm's clavicle (a moved arm's never). */
export function trunkScaled(part: BasePart, refs: LayerRefs): boolean {
  if (part === 'clavL') return !refs.arms.l;
  if (part === 'clavR') return !refs.arms.r;
  return part === 'trunk';
}

/** The base parts of an upper/head clip's two actions (LayeredMixer): the arms it overrides and its core. */
export interface ClipParts {
  /** Overridden at the layer weight: the moved arms with their clavicles. */
  arms: BasePart[];
  sides: Readonly<Record<ArmSide, boolean>>;
  /** At weight × trunk gain on the upper layer: the trunk and the idle arms' clavicles (`coreSides`); the head: the neck. */
  core: BasePart[];
  coreSides: Readonly<Record<ArmSide, boolean>>;
  /** The core plays as a delta against the reference (else it overrides). */
  delta: boolean;
}

export function clipParts(layer: 'upper' | 'head', refs: LayerRefs): ClipParts {
  if (layer === 'head') return { arms: [], sides: { l: false, r: false }, core: ['neck'], coreSides: { l: false, r: false }, delta: refs.ref !== null };
  const { l, r } = refs.arms;
  return {
    arms: [...(l ? ['armL', 'clavL'] as const : []), ...(r ? ['armR', 'clavR'] as const : [])], sides: refs.arms,
    core: ['trunk', ...(l ? [] : ['clavL'] as const), ...(r ? [] : ['clavR'] as const)], coreSides: { l: !l, r: !r },
    delta: refs.ref !== null,
  };
}

/** One layer clip's local rotations at a frame, for composeLayers. */
export interface LayerPoseInput {
  layer: 'upper' | 'head';
  pose: ReadonlyMap<string, Quaternion>;
  weight: number;
  refs: LayerRefs;
}

const IDENTITY = new Quaternion();

/**
 * The layer mix as LayeredMixer plays it through the AnimationMixer, for one base at full weight: per bone the
 * overriding layers slerp in by weight (the trunk's by weight × gain), then the reference deltas multiply on
 * (q · slerp(1, q_ref⁻¹ · q_clip, w), the trunk's by weight × gain). "The trunk" is the spine and the clavicles of the
 * arms the clip leaves idle (trunkScaled). Bones missing from `base` are skipped.
 */
export function composeLayers(base: ReadonlyMap<string, Quaternion>, layers: readonly LayerPoseInput[], gain: number): Map<string, Quaternion> {
  const out = new Map<string, Quaternion>();
  for (const [bone, b] of base) {
    const part = partOf(bone);
    const overrides: Array<[Quaternion, number]> = [];
    const deltas: Quaternion[] = [];
    for (const l of layers) {
      const mode = partMode(l.layer, part, l.refs);
      const clip = l.pose.get(bone);
      if (mode === 'none' || !clip) continue;
      const w = Math.min(1, Math.max(0, l.weight)) * (trunkScaled(part, l.refs) ? gain : 1);
      if (w <= 0) continue;
      const r = l.refs.ref?.get(bone);
      if (mode === 'override') overrides.push([clip, w]);
      else if (r) deltas.push(IDENTITY.clone().slerp(r.clone().invert().multiply(clip), w));
    }
    // Normal blending as three.js accumulates it: the base first (1 − Σw), each next one slerped in by w / Σ so far.
    const total = overrides.reduce((s, [, w]) => s + w, 0);
    const q = b.clone();
    let cumulative = Math.max(0, 1 - total);
    for (const [clip, w] of overrides) {
      if (cumulative <= 0) q.copy(clip);
      else q.slerp(clip, w / (cumulative + w));
      cumulative += w;
    }
    for (const d of deltas) q.multiply(d);
    out.set(bone, q.normalize());
  }
  return out;
}

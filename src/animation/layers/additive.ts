// Additive layer (SPEC §30.1, L1): a clip made additive against its own frame 0 with AnimationUtils.makeClipAdditive,
// through the additive mask (no Root, pelvis or leg tracks). makeClipAdditive rewrites values in place, so the masked
// tracks are cloned first; the result is cached per source clip (shared by every character of a sex).
// Follow-up #44 (SPEC §30.2): `referenceClip` makes an upper/head clip's trunk or neck additive against its authoring
// reference (layers/reference.ts) instead: every key becomes q_ref⁻¹ · q, so the mixer plays q_base · q_ref⁻¹ · q_clip.
import { AdditiveAnimationBlendMode, AnimationClip, AnimationUtils, Quaternion, type KeyframeTrack } from 'three';
import { type BasePart, BASE_PARTS, filterTracks, trackPart, trackTarget } from './masks.ts';

/** Clips are resampled to 30 fps by the clip library (SPEC §7.3). */
const FPS = 30;

const cache = new WeakMap<AnimationClip, AnimationClip>();

export function additiveClip(clip: AnimationClip): AnimationClip {
  let additive = cache.get(clip);
  if (!additive) {
    const tracks = filterTracks(clip.tracks, 'additive').map((t) => t.clone());
    additive = new AnimationClip(`${clip.name}#additive`, clip.duration, tracks);
    AnimationUtils.makeClipAdditive(additive, 0, additive, FPS);
    additive.blendMode = AdditiveAnimationBlendMode;
    cache.set(clip, additive);
  }
  return additive;
}

const refCache = new WeakMap<AnimationClip, Map<string, AnimationClip>>();
const INVERSE = new Quaternion();
const VALUE = new Quaternion();

/** The rotation tracks of the given parts as deltas against `ref` (bones without a reference are left out), cached per (clip, parts). */
export function referenceClip(clip: AnimationClip, parts: readonly BasePart[], ref: ReadonlyMap<string, Quaternion>): AnimationClip {
  const key = BASE_PARTS.filter((p) => parts.includes(p)).join('+');
  let byKey = refCache.get(clip);
  if (!byKey) refCache.set(clip, (byKey = new Map()));
  let out = byKey.get(key);
  if (!out) {
    const tracks: KeyframeTrack[] = [];
    for (const track of clip.tracks) {
      const { bone, property } = trackTarget(track.name);
      const r = ref.get(bone);
      if (property !== 'quaternion' || !r || !parts.includes(trackPart(track.name))) continue;
      const delta = track.clone();
      INVERSE.copy(r).invert();
      const v = delta.values;
      for (let i = 0; i + 3 < v.length; i += 4) {
        VALUE.set(v[i]!, v[i + 1]!, v[i + 2]!, v[i + 3]!).premultiply(INVERSE).normalize();
        v[i] = VALUE.x;
        v[i + 1] = VALUE.y;
        v[i + 2] = VALUE.z;
        v[i + 3] = VALUE.w;
      }
      tracks.push(delta);
    }
    out = new AnimationClip(`${clip.name}#ref:${key}`, clip.duration, tracks, AdditiveAnimationBlendMode);
    byKey.set(key, out);
  }
  return out;
}

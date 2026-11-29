// A calmer walk (docs/GAME_FEEDBACK.md 1; the user: "the walk, the arms swing too much", "the characters swing the arms
// way too much, it's not a natural walk"): the roam walk clips' arm tracks keep their average pose (the arms hang where
// they hang) and keep only part of their swing around it. The films' clips are untouched: this runs on the game's baked
// clips when they load (engine/clips.ts). No React.
import { type AnimationClip, Quaternion, QuaternionKeyframeTrack } from 'three';

/** How much of the swing each arm bone keeps (1 = all of it, 0 = none). */
export const ARM_SWING: Readonly<Record<string, number>> = {
  clavicle: 0.5,
  upperarm: 0.4,
  lowerarm: 0.5,
  hand: 0.6,
};

const ARM_TRACK = /(clavicle|upperarm|lowerarm|hand)_[lr]\.quaternion$/;

/** The average of a track's rotations (sign-aligned to the first, then normalised). */
export function meanRotation(values: ArrayLike<number>): Quaternion {
  const ref = new Quaternion(values[0], values[1], values[2], values[3]);
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < values.length; i += 4) {
    const s = ref.x * values[i]! + ref.y * values[i + 1]! + ref.z * values[i + 2]! + ref.w * values[i + 3]! < 0 ? -1 : 1;
    for (let k = 0; k < 4; k++) sum[k]! += s * values[i + k]!;
  }
  return new Quaternion(sum[0], sum[1], sum[2], sum[3]).normalize();
}

/** The clip with its arm tracks' swing scaled (ARM_SWING) around their average rotation; other tracks as they are. */
export function calmArms(clip: AnimationClip, swing: Readonly<Record<string, number>> = ARM_SWING): AnimationClip {
  const out = clip.clone();
  out.tracks = out.tracks.map((track) => {
    const m = track.name.match(ARM_TRACK);
    if (!m || !(track instanceof QuaternionKeyframeTrack)) return track;
    const keep = swing[m[1]!] ?? 1;
    const values = Float32Array.from(track.values);
    const mean = meanRotation(values);
    const q = new Quaternion();
    for (let i = 0; i < values.length; i += 4) {
      q.set(values[i]!, values[i + 1]!, values[i + 2]!, values[i + 3]!);
      const calm = mean.clone().slerp(q, keep);
      values[i] = calm.x;
      values[i + 1] = calm.y;
      values[i + 2] = calm.z;
      values[i + 3] = calm.w;
    }
    return new QuaternionKeyframeTrack(track.name, Float32Array.from(track.times), values);
  });
  return out;
}

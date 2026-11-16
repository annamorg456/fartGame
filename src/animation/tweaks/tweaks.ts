// Pose tweaks (SPEC §7.4): torso twist (±30°, spread over the three spine bones) and head tilt (±20°), additive on
// top of the clip, in rest-global axes carried by the parents.
import type { Bone, Quaternion } from 'three';
import { applyCarried } from './carried.ts';

export const TWIST_LIMIT = 30;
export const TILT_LIMIT = 20;
const SPINE = ['spine_01', 'spine_02', 'spine_03'] as const;

export interface Tweaks {
  torsoTwist: number;
  headTilt: number;
}

export const clampTweak = (value: number, limit: number): number =>
  Number.isFinite(value) ? Math.min(limit, Math.max(-limit, value)) : 0;

/** Euler degrees per bone for the tweaks (pure). Positive twist turns the chest to the character's left. */
export function tweakRotations(tweaks: Tweaks): Array<[string, [number, number, number]]> {
  const twist = clampTweak(tweaks.torsoTwist, TWIST_LIMIT) / SPINE.length;
  const tilt = clampTweak(tweaks.headTilt, TILT_LIMIT);
  const out: Array<[string, [number, number, number]]> = [];
  if (twist !== 0) for (const bone of SPINE) out.push([bone, [0, twist, 0]]);
  if (tilt !== 0) out.push(['head', [0, 0, tilt]]);
  return out;
}

export function applyTweaks(bones: Map<string, Bone>, rest: Map<string, Quaternion>, tweaks: Tweaks): void {
  for (const [name, degrees] of tweakRotations(tweaks)) {
    const bone = bones.get(name);
    if (bone) applyCarried(bone.quaternion, rest.get(name), degrees);
  }
}

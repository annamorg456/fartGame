// Body-aware pose correctives (SPEC §7.5): small additive rotations per clip, scaled by the body parameters (for
// example upper-arm abduction += k × max(weight, chest, armThickness)). Computed once per pose or body change.
import type { Bone, Quaternion } from 'three';
import type { ClipInfo } from '../../assets/manifest.ts';
import { applyCarried } from '../tweaks/carried.ts';

export type Corrective = NonNullable<ClipInfo['correctives']>[number];

/** Weight of one corrective: the max of the weighted body parameters, clamped to 0–1 (only heavier bodies push). */
export function correctiveWeight(params: Record<string, number>, body: Readonly<Record<string, number>>): number {
  let w = 0;
  for (const [key, factor] of Object.entries(params)) w = Math.max(w, (body[key] ?? 0) * factor);
  return Math.min(1, Math.max(0, w));
}

/** Resolved Euler degrees per bone for a clip and a body (pure). */
export function resolveCorrectives(list: readonly Corrective[] | undefined, body: Readonly<Record<string, number>>): Array<[string, [number, number, number]]> {
  const out: Array<[string, [number, number, number]]> = [];
  for (const c of list ?? []) {
    const w = correctiveWeight(c.params, body);
    if (w > 0) out.push([c.bone, [c.rotation[0] * w, c.rotation[1] * w, c.rotation[2] * w]]);
  }
  return out;
}

export function applyCorrectives(bones: Map<string, Bone>, rest: Map<string, Quaternion>, resolved: ReadonlyArray<[string, [number, number, number]]>): void {
  for (const [name, degrees] of resolved) {
    const bone = bones.get(name);
    if (bone) applyCarried(bone.quaternion, rest.get(name), degrees);
  }
}

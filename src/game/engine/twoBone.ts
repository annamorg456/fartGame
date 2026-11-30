// Where a two-bone limb's middle joint goes (engine/character.ts bends it, engine/limbNet.ts looks for the way out). Pure.
import type { Vector3 } from 'three';

export interface LimbPose {
  root: Vector3;
  /** The knee or elbow. */
  mid: Vector3;
  end: Vector3;
}

/**
 * The limb with its end at `goal` (as near as it reaches), its middle joint in the plane it is in now, turned towards `pole`
 * (an offset of the middle joint), a straight one towards `spare`; null for a straight limb with no plane.
 */
export function bendTwoBone(p: LimbPose, goal: Vector3, pole?: Vector3, spare?: Vector3): LimbPose | null {
  const l1 = p.mid.distanceTo(p.root);
  const l2 = p.end.distanceTo(p.mid);
  const dir = goal.clone().sub(p.root);
  const d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(l1 + l2 - 1e-3, dir.length()));
  dir.normalize();
  const out = p.mid.clone().sub(p.root);
  if (pole) out.add(pole);
  out.addScaledVector(dir, -out.dot(dir));
  // (Nearly straight: the way a knee goes.)
  if (spare && out.lengthSq() < 4e-4) out.copy(spare).addScaledVector(dir, -spare.dot(dir));
  if (out.lengthSq() < 1e-8) return null;
  out.normalize();
  const cos = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  return {
    root: p.root.clone(),
    mid: p.root.clone().addScaledVector(dir, l1 * cos).addScaledVector(out, l1 * Math.sqrt(1 - cos * cos)),
    end: p.root.clone().addScaledVector(dir, d),
  };
}

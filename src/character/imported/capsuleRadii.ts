// Body proxy capsules of an imported character (SPEC §12, §28.3, B17): the segments come from the mapped bones like
// for our bodies; the radii are estimated from the mesh: per capsule, the distances of the vertices mainly weighted
// to its bones from the segment (bind pose), at the 60th percentile. Capsules without enough vertices keep the
// neutral body's radius scaled to the character's height. three.js only, no React.
import { type SkinnedMesh, Vector3 } from 'three';
import { DEFAULT_BODY_PARAMS } from '../../document/factory.ts';
import { CAPSULES, type CapsuleGroup, capsuleEnd, capsuleRadii } from '../proxy/capsules.ts';

type Vec3 = [number, number, number];

/** Bones whose vertices make each capsule group's flesh. */
const GROUP_BONES: Record<CapsuleGroup, (side: string) => string[]> = {
  pelvis: () => ['pelvis'],
  spine: () => ['spine_01', 'spine_02'],
  chest: () => ['spine_03', 'spine_02'],
  head: () => ['head'],
  thigh: (s) => [`thigh_${s}`],
  shin: (s) => [`calf_${s}`],
  upperarm: (s) => [`upperarm_${s}`],
  forearm: (s) => [`lowerarm_${s}`],
};

const MAX_SAMPLES = 6000;
const MIN_VERTICES = 12;

/** Distance from p to the segment a–b. Pure. */
export function segmentDistance(a: Vec3, b: Vec3, p: Vec3): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const len = ab[0]! * ab[0]! + ab[1]! * ab[1]! + ab[2]! * ab[2]!;
  const t = len > 1e-12 ? Math.min(1, Math.max(0, (ap[0]! * ab[0]! + ap[1]! * ab[1]! + ap[2]! * ab[2]!) / len)) : 0;
  return Math.hypot(ap[0]! - ab[0]! * t, ap[1]! - ab[1]! * t, ap[2]! - ab[2]! * t);
}

/** The q-quantile of values (0–1), or null when empty. Pure. */
export function quantile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
}

/**
 * Radii (m, world) for the 12 capsules. `roleOf` maps a rig bone name to its role; `joint` gives a role's world joint
 * position at rest (mapped bones), or null.
 */
export function estimateCapsuleRadii(mesh: SkinnedMesh, roleOf: (bone: string) => string | undefined, joint: (role: string) => Vec3 | null, heightM: number): Record<string, number> {
  const fallback = capsuleRadii({ ...DEFAULT_BODY_PARAMS, height: Math.max(0.3, heightM / 1.7) }, 'female');
  const geometry = mesh.geometry;
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  const count = geometry.getAttribute('position')?.count ?? 0;
  if (!skinIndex || !skinWeight || count === 0) return fallback;
  mesh.updateMatrixWorld(true);
  const byRole = new Map<string, Vec3[]>();
  const v = new Vector3();
  const step = Math.max(1, Math.ceil(count / MAX_SAMPLES));
  for (let i = 0; i < count; i += step) {
    let best = 0;
    let bestWeight = -1;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      if (w > bestWeight) {
        bestWeight = w;
        best = skinIndex.getComponent(i, k);
      }
    }
    const bone = mesh.skeleton.bones[best];
    const role = bone ? roleOf(bone.name) : undefined;
    if (!role) continue;
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    const list = byRole.get(role) ?? [];
    list.push([v.x, v.y, v.z]);
    byRole.set(role, list);
  }
  const out: Record<string, number> = { ...fallback };
  for (const def of CAPSULES) {
    const a = capsuleEnd(def.a, joint);
    const b = capsuleEnd(def.b, joint);
    if (!a || !b) continue;
    const side = def.id.endsWith('_l') ? 'l' : 'r';
    const points = GROUP_BONES[def.group](side).flatMap((role) => byRole.get(role) ?? []);
    if (points.length < MIN_VERTICES) continue;
    const r = quantile(points.map((p) => segmentDistance(a, b, p)), 0.6);
    const base = fallback[def.id] ?? 0.05;
    // Loose clothes, capes and hair skinned to a bone should not make a giant capsule.
    if (r !== null && Number.isFinite(r)) out[def.id] = Math.round(Math.min(base * 2.2, Math.max(base * 0.4, r)) * 10000) / 10000;
  }
  return out;
}

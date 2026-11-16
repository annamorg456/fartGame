// Contact proxies and solver pose of a live character (SPEC §41, CLIP1): the posed bones read from the runtime, the
// radii refitted from the document body (cached per body object). Used by the scan, the overlay and ATT2's Lift out
// of clipping. No React.
import { Quaternion, Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { CharacterEntity } from '../../document/types.ts';
import { buildProxies, type ContactProxy, PROXY_BONES, proxyRadii, type Vec3 } from '../../interaction/contacts/proxies.ts';
import { type PoseSnapshot, SOLVER_BONES } from '../../interaction/contacts/solve.ts';

const v = new Vector3();
const q = new Quaternion();

const radiiCache = new WeakMap<object, Record<string, number>>();

function radiiOf(entity: CharacterEntity): Record<string, number> {
  let radii = radiiCache.get(entity.body);
  if (!radii) {
    radii = proxyRadii(entity.body, entity.source.sex);
    radiiCache.set(entity.body, radii);
  }
  return radii;
}

export const scaleOf = (entity: CharacterEntity): number => (Number.isFinite(entity.body.height) && entity.body.height > 0 ? entity.body.height : 1);

/** World contact proxies of a posed character. */
export function proxiesOf(entity: CharacterEntity, runtime: CharacterRuntime): ContactProxy[] {
  const joints = new Map<string, Vec3 | null>();
  for (const bone of PROXY_BONES) {
    const node = runtime.boneWorld(bone);
    joints.set(bone, node ? (node.getWorldPosition(v), [v.x, v.y, v.z]) : null);
  }
  return buildProxies((bone) => joints.get(bone) ?? null, radiiOf(entity), scaleOf(entity));
}

/** The solver's view of a posed character: joint positions, bone and parent world rotations. */
export function poseOf(entity: CharacterEntity, runtime: CharacterRuntime): PoseSnapshot {
  const out: PoseSnapshot = { joints: {}, world: {}, parentWorld: {}, scale: scaleOf(entity) };
  for (const bone of [...SOLVER_BONES, 'neck_01', 'head']) {
    const node = runtime.boneWorld(bone);
    if (!node) continue;
    node.getWorldPosition(v);
    out.joints[bone] = [v.x, v.y, v.z];
    node.getWorldQuaternion(q);
    out.world[bone] = [q.x, q.y, q.z, q.w];
    if (node.parent) {
      node.parent.getWorldQuaternion(q);
      out.parentWorld[bone] = [q.x, q.y, q.z, q.w];
    }
  }
  return out;
}

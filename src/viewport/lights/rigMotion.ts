// Rig light motion in the viewport (SPEC §34.3, LGT2): places a rig light's root group every frame from the scene at
// the playhead, after characters and attachments are posed: three-point lights at their offset from the target's
// chest, aimed at it; the flashlight in the hand, shining along the character's facing; party spots aimed at their
// Lissajous sweep point. Stateless, so scrubbing, playback and renders match.
import { Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import type { LightEntity, Vec3 } from '../../document/types.ts';
import { followPosition, handBeamDirection, sweepPoint } from '../../rooms/lighting/rigs/model.ts';
import { sceneTargets } from '../views/cameraTargets.ts';

const point = new Vector3();
const eye = new Vector3();
const aim = new Vector3();
const m = new Matrix4();
const UP = new Vector3(0, 1, 0);
const ALT_UP = new Vector3(0, 0, -1);
const parentQ = new Quaternion();

/** Points the group's −Z from `from` toward `to` (world), as three.js does for lights. */
function aimGroup(group: Object3D, from: Vector3, to: Vector3): void {
  if (from.distanceToSquared(to) < 1e-10) return;
  const up = Math.abs(aim.copy(to).sub(from).normalize().dot(UP)) > 0.999 ? ALT_UP : UP;
  m.lookAt(from, to, up);
  group.quaternion.setFromRotationMatrix(m);
  if (group.parent) group.quaternion.premultiply(group.parent.getWorldQuaternion(parentQ).invert());
}

function setWorldPosition(group: Object3D, p: Vector3): void {
  group.position.copy(p);
  if (group.parent) group.parent.worldToLocal(group.position);
}

/** True when the rig moves this light (its transform is then an offset, or ignored). */
export function rigMoves(light: LightEntity): boolean {
  return !!(light.rig?.follow || light.rig?.sweep);
}

/** Places a rig light's root for the scene time `t`. Returns false when it is not a moving rig light. */
export function placeRigLight(group: Object3D, light: LightEntity, t: number): boolean {
  const rig = light.rig;
  if (!rig) return false;
  if (rig.follow) {
    const target = sceneTargets.point(rig.follow.targetId, rig.follow.bone, point);
    if (!target) return true;
    const p = followPosition(rig.follow, [target.x, target.y, target.z], light.transform.position);
    eye.set(p[0], p[1], p[2]);
    setWorldPosition(group, eye);
    if (rig.follow.mode === 'hand') {
      const d = handBeamDirection(sceneTargets.yawDeg(rig.follow.targetId));
      aimGroup(group, eye, point.set(eye.x + d[0], eye.y + d[1], eye.z + d[2]));
    } else aimGroup(group, eye, target);
    group.updateMatrixWorld(true);
    return true;
  }
  if (rig.sweep) {
    const at: Vec3 = sweepPoint(rig.sweep, t);
    group.updateWorldMatrix(true, false);
    eye.setFromMatrixPosition(group.matrixWorld);
    aimGroup(group, eye, point.set(at[0], at[1], at[2]));
    group.updateMatrixWorld(true);
    return true;
  }
  return false;
}

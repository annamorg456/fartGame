// Where prank props and their effects are in the viewport (SPEC §23, P4): the world frame of a held prop (a hand or the
// nose of its character: the bone's position plus an offset in the character's space, turned like the character root,
// as event bones do, §22.4c) and the world frame of a prank prop's nozzle. No React.
import { Quaternion, Vector3 } from 'three';
import type { PrankSocket, Vec3 } from '../../document/types.ts';
import { prankDef, type PrankKind } from '../../interaction/pranks/model.ts';
import { createFrame, type PathFrame } from '../../particles/path.ts';
import { boneFrame } from '../particles/frames.ts';
import { rootOf } from '../objects.ts';

/** Bone and character-space offset of each socket (first values: the can's grip is mid-height in the palm). */
export const SOCKET_BONES: Readonly<Record<PrankSocket, { bone: string; offset: Vec3; label: string }>> = {
  hand_r: { bone: 'hand_r', offset: [0, -0.1, 0.03], label: 'Right hand' },
  hand_l: { bone: 'hand_l', offset: [0, -0.1, 0.03], label: 'Left hand' },
  nose: { bone: 'head', offset: [0, 0.065, 0.11], label: 'Nose' },
  // P7: the gas mask is placed from the head's bind pose (GasMaskView); this is only the fallback frame.
  face: { bone: 'head', offset: [0, 0.07, 0.09], label: 'Face' },
  // §49.4: the leash's cuffs go on both wrists (LeashView); this is only the fallback frame.
  wrists: { bone: 'hand_r', offset: [0, 0, 0], label: 'Wrists' },
};

/** The world frame a held prop's root takes (false while the character is not built). */
export function heldFrame(characterId: string, socket: PrankSocket, out: PathFrame): boolean {
  const s = SOCKET_BONES[socket];
  return boneFrame(characterId, s.bone, s.offset, out);
}

const p = new Vector3();
const q = new Quaternion();

/** The world frame of a prank prop's nozzle (its socket point, turned like the prop). */
export function nozzleFrame(propId: string, kind: PrankKind, out: PathFrame): boolean {
  const root = rootOf(propId);
  if (!root) return false;
  root.updateWorldMatrix(true, false);
  p.set(...prankDef(kind).socket.position).applyMatrix4(root.matrixWorld);
  root.getWorldQuaternion(q);
  out.position[0] = p.x; out.position[1] = p.y; out.position[2] = p.z;
  out.quaternion[0] = q.x; out.quaternion[1] = q.y; out.quaternion[2] = q.z; out.quaternion[3] = q.w;
  return true;
}

const dir = new Vector3();

/** The nozzle's spray direction in world space. */
export function nozzleDirection(frame: PathFrame, kind: PrankKind): Vec3 {
  dir.set(...prankDef(kind).socket.direction).normalize()
    .applyQuaternion(q.set(frame.quaternion[0], frame.quaternion[1], frame.quaternion[2], frame.quaternion[3]));
  return [dir.x, dir.y, dir.z];
}

export const scratchFrame = (): PathFrame => createFrame();

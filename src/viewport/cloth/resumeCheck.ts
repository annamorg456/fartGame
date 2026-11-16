// Resuming the cloth recording without the 12-frame replay (PERF6, SPEC §44.7, §45.6). Between two sampler slices the
// editor draws frames at the playhead, which can leave a clip crossfade running; each slice therefore replayed the 12
// frames before it (RESUME_ROLL) so the recording stays the sequential one. Now a slice first re-poses only the last
// recorded frame and compares every character's pose (bone and root transforms, bit for bit) with the pose that frame
// had at the end of the previous slice: when they are equal and no character has a crossfade or a clip load running
// (the only state carried from frame to frame: clip time and look-at are functions of the scene time), the slice
// continues there; otherwise it replays as before. React-free.
import type { Object3D } from 'three';
import { identityOf, InputSignature } from '../../character/hair/inputSignature.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

const pose = new InputSignature();
const bones = new WeakMap<Object3D, Object3D[]>();

function bonesOf(root: Object3D): Object3D[] {
  let list = bones.get(root);
  if (!list) {
    const found: Object3D[] = [];
    root.traverse((o) => {
      if ((o as Object3D & { isBone?: boolean }).isBone) found.push(o);
    });
    list = found;
    bones.set(root, list);
  }
  return list;
}

function addTransform(sig: InputSignature, o: Object3D): void {
  sig.add(o.position.x);
  sig.add(o.position.y);
  sig.add(o.position.z);
  sig.add(o.quaternion.x);
  sig.add(o.quaternion.y);
  sig.add(o.quaternion.z);
  sig.add(o.quaternion.w);
  sig.add(o.scale.x);
  sig.add(o.scale.y);
  sig.add(o.scale.z);
}

/** Every character's placement and pose (its group's transform and matrix, the root's and every bone's transform). */
function addPose(sig: InputSignature): void {
  sig.begin();
  for (const [, runtime] of characterRuntimes.entries()) {
    sig.add(identityOf(runtime));
    const group = runtime.root.parent;
    if (group) {
      addTransform(sig, group);
      sig.addAll(group.matrix.elements);
    }
    addTransform(sig, runtime.root);
    const list = bonesOf(runtime.root);
    sig.add(list.length);
    for (const bone of list) addTransform(sig, bone);
  }
}

/** No character has a crossfade ramp or a clip load running. */
export function charactersSettled(): boolean {
  for (const [, runtime] of characterRuntimes.entries()) if (!runtime.isSettled()) return false;
  return true;
}

/** The pose after the slice's last step (the frame the next slice resumes after). */
export function rememberPose(): void {
  addPose(pose);
  pose.commit();
}

/** The current pose equals the remembered one bit for bit. */
export function samePose(): boolean {
  addPose(pose);
  return pose.unchanged();
}

/** A new sweep (or a skipped slice): nothing to resume from. */
export function forgetPose(): void {
  pose.reset();
}

// The per-character dirty signature (PERF7, SPEC §45.7). A character's update() is a pure function of its scene time,
// its look-at target (plus its root's world matrix while it looks at something), its pose revision and what its
// setters changed since (an input epoch). When none of that changed and nothing is still settling (clip loads,
// crossfades, a spring window refining), the skeleton is put back exactly as the last full update left it (every
// bone's position, rotation and scale, saved before attachments, contact fixes and stacks add their per-frame changes)
// instead of being posed again; morph weights, the living body, the flush and the spring offsets keep their outputs.
// Editor only (profile.poseSkipUnchanged): renders, scans and the cloth recorder pose every step. three.js only.
import type { Bone, Matrix4, Vector3 } from 'three';
import { InputSignature } from './hair/inputSignature.ts';

const STRIDE = 10;

export class PoseSkip {
  private readonly sig = new InputSignature();
  private readonly saved: Float64Array;
  private valid = false;

  constructor(private readonly bones: readonly Bone[]) {
    this.saved = new Float64Array(bones.length * STRIDE);
  }

  /**
   * This frame's inputs; true when they equal the last full update's (restore() then stands in for posing). `root` is
   * read only with a look-at target (current: the caller updated it).
   */
  same(clock: number, look: Vector3 | null, root: Matrix4, revision: number, epoch: number): boolean {
    const sig = this.sig;
    sig.begin();
    sig.add(clock);
    sig.add(revision);
    sig.add(epoch);
    if (look) {
      sig.add(1);
      sig.add(look.x);
      sig.add(look.y);
      sig.add(look.z);
      sig.addAll(root.elements);
    } else {
      sig.add(0);
    }
    return this.valid && sig.unchanged();
  }

  /** After a full update with the inputs of the last same(): they and this skeleton become the reference. */
  save(): void {
    this.sig.commit();
    const d = this.saved;
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i]!;
      const o = i * STRIDE;
      d[o] = b.position.x;
      d[o + 1] = b.position.y;
      d[o + 2] = b.position.z;
      d[o + 3] = b.quaternion.x;
      d[o + 4] = b.quaternion.y;
      d[o + 5] = b.quaternion.z;
      d[o + 6] = b.quaternion.w;
      d[o + 7] = b.scale.x;
      d[o + 8] = b.scale.y;
      d[o + 9] = b.scale.z;
    }
    this.valid = true;
  }

  /** The skeleton as the last full update left it (the caller updates the world matrices). */
  restore(): void {
    const d = this.saved;
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i]!;
      const o = i * STRIDE;
      b.position.set(d[o]!, d[o + 1]!, d[o + 2]!);
      b.quaternion.set(d[o + 3]!, d[o + 4]!, d[o + 5]!, d[o + 6]!);
      b.scale.set(d[o + 7]!, d[o + 8]!, d[o + 9]!);
    }
  }

  /** Forget the reference: the next update poses in full. */
  reset(): void {
    this.valid = false;
    this.sig.reset();
  }
}

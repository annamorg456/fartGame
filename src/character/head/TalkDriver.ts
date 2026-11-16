// Talking on a character runtime (SPEC §31, V1): samples the voice lines (animation/talk.ts) at the scene time and
// applies the head nods, tilts and turns as an additive rotation of `neck_01` (40 %) and `head` (60 %) in character
// space, after the layers and the look-at, so it works in any base pose (seated, lying, stacked). The mouth value is
// written by the runtime on the face layer (`mouth_open` + a little `lips_part`); a character without a mouth morph
// bobs its head with the mouth curve instead (the fallback for imported rigs, §31.4).
import { Euler, type Object3D, Quaternion, type Skeleton } from 'three';
import { SILENT, type TalkFrame, type TalkLine, talkAt } from '../../animation/talk.ts';

const SHARES: ReadonlyArray<readonly [string, number]> = [['neck_01', 0.4], ['head', 0.6]];

export class TalkDriver {
  private lines: readonly TalkLine[] = [];
  private frame: TalkFrame = SILENT;
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly qPart = new Quaternion();
  private readonly qRoot = new Quaternion();
  private readonly qParent = new Quaternion();
  private readonly q = new Quaternion();

  set(lines: readonly TalkLine[]): void {
    this.lines = lines;
  }

  get active(): boolean {
    return this.lines.length > 0;
  }

  /** QR4: a line plays at scene time t (blink rate, gaze state). */
  speakingAt(t: number): boolean {
    for (const l of this.lines) if (t >= l.start && t < l.start + l.length) return true;
    return false;
  }

  /** Samples the lines at t (call once per frame before `mouth` and `pose`). */
  sample(t: number, bob: boolean): TalkFrame {
    this.frame = this.lines.length ? talkAt(this.lines, t, bob) : SILENT;
    return this.frame;
  }

  /** Mouth openness of the last sample (0–1). */
  get mouth(): number {
    return this.frame.mouth;
  }

  /** QR5: the last sample (mouth shapes and the speech emphasis). */
  get last(): Readonly<TalkFrame> {
    return this.frame;
  }

  /** Adds the sampled head motion to the posed skeleton (`root`: the character's root, defines character space). */
  pose(skeleton: Skeleton, root: Object3D): void {
    const f = this.frame;
    if (Math.abs(f.pitch) + Math.abs(f.roll) + Math.abs(f.yaw) < 1e-5) return;
    root.getWorldQuaternion(this.qRoot);
    for (const [name, share] of SHARES) {
      const bone = skeleton.getBoneByName(name);
      if (!bone?.parent) continue;
      // World rotation R = root · Rchar · root⁻¹; local premultiply = parent⁻¹ · R · parent.
      this.euler.set(f.pitch * share, f.yaw * share, f.roll * share, 'YXZ');
      this.qPart.setFromEuler(this.euler);
      this.q.copy(this.qRoot).multiply(this.qPart).multiply(this.qRoot.clone().invert());
      bone.parent.getWorldQuaternion(this.qParent);
      const local = this.qParent.clone().invert().multiply(this.q).multiply(this.qParent);
      bone.quaternion.premultiply(local);
      bone.updateMatrixWorld(true);
    }
  }
}

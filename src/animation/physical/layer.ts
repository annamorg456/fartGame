// A character's physical layer (ANQ3, SPEC §44.6), owned by its runtime. three.js only, no React.
//   layer.set({ amount, impulses, path });   // per frame from the viewport driver (impulses in the character's frame)
//   layer.apply(t, root, ctx);              // after the clips (and tweaks, struggle, overrides), before talk nods
//   layer.startAt(pose, root)               // the ragdoll's start on a skeleton posed at another time (driver)
//   layer.ragdoll(start, points, weight);    // a baked frame on the bones (after attachments placed the root)
// The responses are a pure function of the scene time, the impulses and the posed skeleton.
import { type Bone, type Object3D, Quaternion, type Skeleton, Vector3 } from 'three';
import { restRotations } from '../tweaks/carried.ts';
import { addLean, addSlump, bodyFactors, type BodyFactors, clampRotations, DEFAULT_PHYSICALITY, type PhysicalImpulse, responseRotations } from './responses.ts';
import { addSwing, chestLag, type RootPath, rootLag } from './swing.ts';
import { applyBodyRotations, applyRagdoll, bodyFrame, captureRagdoll, limbHinges, type RagdollStart, restoreBones, saveBones } from './rig.ts';

export interface PhysicalFrame {
  /** Physicality at the playhead (0 = off). */
  amount: number;
  /** Impulses in the character's frame (sorted by time). */
  impulses: readonly PhysicalImpulse[];
  /** The root path for the pendulum arm swing (its transform keys), null = it does not travel. */
  path: RootPath | null;
}

/** What the runtime knows about the posed clips this frame. */
export interface PhysicalContext {
  /** Share of the base pose that sits (0–1) and that leans on something (0–1). */
  sit: number;
  lean: number;
  /** Weights of keyed upper and head actions (keyed animation wins over the layer there). */
  upper: number;
  head: number;
  /** Chest window for the head bob ([y, z] root space, oldest first), null = none. */
  chest: ReadonlyArray<readonly [number, number]> | null;
}

export class PhysicalLayer {
  private readonly bones = new Map<string, Bone>();
  private frame: PhysicalFrame | null = null;
  /** Dev/QA: the rotations of the last apply() (bone → degrees about the body's axes) and its context. */
  last: { rotations: Array<[string, number[]]>; ctx: Omit<PhysicalContext, 'chest'> } | null = null;
  private body: BodyFactors = bodyFactors(undefined);
  private readonly pelvisRest: Quaternion | undefined;
  /** The elbow and knee hinges (rig.ts limbHinges): the ragdoll bends the limbs in them. */
  private readonly hinges: ReadonlyMap<string, Vector3>;
  private readonly frameQ = new Quaternion();
  private readonly frameInv = new Quaternion();
  private readonly v = new Vector3();
  /** World direction → the body's frame ([x, z]: its left, its front); unit when it has any part in that plane. */
  private readonly toBody = (w: readonly [number, number, number]): readonly [number, number] => {
    const d = this.v.set(w[0], w[1], w[2]).applyQuaternion(this.frameInv);
    return [d.x, d.z];
  };

  constructor(private readonly skeleton: Skeleton, private readonly seed: number) {
    for (const bone of skeleton.bones) this.bones.set(bone.name, bone);
    const rest = restRotations(skeleton);
    this.pelvisRest = rest.get('pelvis');
    this.hinges = limbHinges(rest);
  }

  setBody(body: { weight?: number; muscle?: number }): void {
    this.body = bodyFactors(body);
  }

  set(frame: PhysicalFrame | null): void {
    this.frame = frame;
  }

  get amount(): number {
    return this.frame?.amount ?? 0;
  }

  /** The responses, slump, lean and swing at scene time t on the posed bones. */
  apply(t: number, root: Object3D, ctx: PhysicalContext): void {
    const frame = this.frame;
    if (!frame || !(frame.amount > 0)) return;
    const arms = Math.max(0, 1 - ctx.upper);
    const head = Math.max(0, 1 - ctx.head);
    root.updateMatrixWorld(true);
    bodyFrame(this.bones, this.pelvisRest, root, this.frameQ);
    this.frameInv.copy(this.frameQ).invert();
    const opts = { amount: frame.amount, body: this.body, arms, head, toBody: this.toBody };
    const rotations = responseRotations(frame.impulses, t, opts);
    addSlump(rotations, ctx.sit, opts);
    addLean(rotations, ctx.lean, t, this.seed, opts);
    // The arms swing only while standing (seated arms rest on something).
    addSwing(rotations, rootLag(ctx.sit > 0.5 ? null : frame.path, t), chestLag(ctx.chest), frame.amount / DEFAULT_PHYSICALITY, arms, head);
    clampRotations(rotations);
    this.last = { rotations: [...rotations].map(([b, r]) => [b, r.map((v) => Math.round(v * 10) / 10)]), ctx: { sit: ctx.sit, lean: ctx.lean, upper: ctx.upper, head: ctx.head } };
    applyBodyRotations(this.bones, this.frameQ, rotations);
  }

  /**
   * The ragdoll's start: `pose()` poses the skeleton at the start time (clips only), the points and rotations are read
   * in world, then the bones are put back as they were.
   */
  startAt(pose: () => void, root: Object3D): RagdollStart {
    return this.posed(pose, root, () => captureRagdoll(this.bones));
  }

  /** Runs `fn` on the skeleton posed by `pose()` (another scene time), then puts the bones back. */
  posed<T>(pose: () => void, root: Object3D, fn: () => T): T {
    const saved = saveBones(this.skeleton.bones);
    try {
      pose();
      root.updateWorldMatrix(true, true);
      return fn();
    } finally {
      restoreBones(this.skeleton.bones, saved);
      root.updateMatrixWorld(true);
    }
  }

  /** A baked ragdoll frame (world points) on the bones by `weight`; the matrices are updated after. */
  ragdoll(start: RagdollStart, points: ArrayLike<number>, weight: number, root: Object3D): void {
    if (!(weight > 0)) return;
    root.updateWorldMatrix(true, true);
    applyRagdoll(this.bones, start, points, weight, this.hinges);
    root.updateMatrixWorld(true);
  }
}

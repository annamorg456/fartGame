// The finger layer of a character runtime (SPEC §43.2, QR2): after the clips and the physical layer, each hand gets
// its pose: the per-hand override (Properties → Feet and hands), else the fitted grip of what it holds (a held prank
// prop from the document, or the phone or book of the hand prop slot), then the relax floor. The viewport adds the
// draped pose on hands resting on a surface afterwards (`shape`). No React.
import type { Bone, Quaternion, Skeleton } from 'three';
import { restRotations } from '../tweaks/carried.ts';
import { FingerRig } from './fingerRig.ts';
import { type HandPoseId, type HandShape, POSE_SHAPES } from './fingers.ts';
import { type GripKind, gripFor, gripShape } from './grips.ts';
import type { HandPropKind } from '../attach/props.ts';

type Side = 'l' | 'r';

/** The finger inputs of a character this frame (built by the view from the document). */
export interface HandFrame {
  /** Natural fingers on: relax floor, grips and poses. */
  fingers: boolean;
  /** Per-hand pose override (null = Auto). */
  pose: Record<Side, HandPoseId | null>;
  /** The grip of a held prank prop per hand (null = none). */
  grip: Record<Side, GripKind | null>;
}

/** QA (review sheets): the finger layer off for every character. */
export const handLayerState = { bypass: false };

export const NO_HANDS: HandFrame = { fingers: false, pose: { l: null, r: null }, grip: { l: null, r: null } };

/** Local rest rotations (the bind pose in each bone's parent frame) from the bind-space ones. */
function localRest(skeleton: Skeleton): Map<string, Quaternion> {
  const world = restRotations(skeleton);
  const out = new Map<string, Quaternion>();
  for (const bone of skeleton.bones) {
    const w = world.get(bone.name);
    if (!w) continue;
    const parent = bone.parent ? world.get(bone.parent.name) : undefined;
    out.set(bone.name, parent ? parent.clone().invert().multiply(w) : w.clone());
  }
  return out;
}

const frameKey = (f: HandFrame | null): string => (f ? `${f.fingers}|${f.pose.l}|${f.pose.r}|${f.grip.l}|${f.grip.r}` : '');

export class HandLayer {
  private readonly rig: FingerRig;
  private frame: HandFrame | null = null;
  private key = '';

  constructor(skeleton: Skeleton) {
    const bones = new Map<string, Bone>();
    for (const bone of skeleton.bones) bones.set(bone.name, bone);
    this.rig = new FingerRig(bones, localRest(skeleton));
  }

  /** Sets this frame's inputs; true when they changed (the runtime re-poses). */
  set(frame: HandFrame | null): boolean {
    const key = frameKey(frame);
    this.frame = frame;
    if (key === this.key) return false;
    this.key = key;
    return true;
  }

  /** The shape a hand blends to fully (override, then grip), or null for the clip's own fingers. */
  shapeFor(side: Side, holding: { prop: string; hand: Side } | null): HandShape | null {
    const f = this.frame;
    if (!f) return null;
    const pose = f.pose[side];
    if (pose) return POSE_SHAPES[pose];
    const grip = f.grip[side];
    if (grip) return gripShape(grip);
    if (holding?.hand === side) return gripShape(gripFor({ prop: holding.prop as HandPropKind }));
    return null;
  }

  /** After the clips: overrides and grips, then the relax floor. */
  apply(grip: ReadonlyMap<string, Quaternion> | null, holding: { prop: string; hand: Side } | null): void {
    if (handLayerState.bypass || !this.frame?.fingers || !this.rig.measure(grip)) return;
    for (const side of ['l', 'r'] as const) {
      const shape = this.shapeFor(side, holding);
      this.rig.apply(side, { shape, weight: shape ? 1 : 0, relax: true });
    }
  }

  /** The palm normal and knuckle direction of a hand in its bone's frame (null until the rig is measured). */
  palm(side: Side): { palm: [number, number, number]; forward: [number, number, number] } | null {
    const p = this.rig.palm(side);
    return p ? { palm: [p.palm.x, p.palm.y, p.palm.z], forward: [p.forward.x, p.forward.y, p.forward.z] } : null;
  }

  /** QR4: the idle life's finger fidgets (extra flexion per finger) on hands no override, grip or prop owns. */
  fidget(side: Side, curls: readonly number[], holding: { prop: string; hand: Side } | null): void {
    if (handLayerState.bypass || !this.rig.ready || this.shapeFor(side, holding)) return;
    this.rig.addCurl(side, curls);
  }

  /** The viewport's draped hands (after the hand IK): blend toward a shape, unless an override or a grip owns the hand. */
  shape(side: Side, shape: HandShape, weight: number, holding: { prop: string; hand: Side } | null): void {
    if (handLayerState.bypass || !this.frame?.fingers || !this.rig.ready || weight <= 1e-3) return;
    if (this.shapeFor(side, holding)) return;
    this.rig.apply(side, { shape, weight, relax: true });
  }
}

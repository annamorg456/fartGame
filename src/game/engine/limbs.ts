// A character's arms and legs bent after its pose (engine/limbNet.ts, engine/contactFit.ts' planted feet): two-bone bends
// that are undone before the next pose. No React.
import { type Bone, Quaternion, type Skeleton, Vector3 } from 'three';
import type { BodyContact, Capsule } from './bodyContact.ts';
import { bendTwoBone, type LimbPose } from './twoBone.ts';

export type LimbId = 'leg_l' | 'leg_r' | 'arm_l' | 'arm_r';

export class Limbs {
  private bones: Partial<Record<LimbId, [Bone, Bone, Bone]>> = {};
  private readonly bent: Array<{ bone: Bone; rest: Quaternion }> = [];
  private contact: BodyContact | null = null;
  private spine: Bone[] = [];
  private readonly toes: Partial<Record<LimbId, Bone>> = {};

  /** The body it bends (character.ts setParts). */
  rig(skeleton: Skeleton, contact: BodyContact): void {
    this.bent.length = 0;
    this.contact = contact;
    this.bones = {};
    this.spine = skeleton.bones.filter((b) => /^spine_0[123]$/.test(b.name));
    for (const s of ['l', 'r'] as const) for (const limb of [`leg_${s}`, `arm_${s}`] as const) {
      const names = limb.startsWith('leg') ? [`thigh_${s}`, `calf_${s}`, `foot_${s}`] : [`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`];
      const found = names.map((n) => skeleton.bones.find((b) => b.name === n));
      if (found.every(Boolean)) this.bones[limb] = found as [Bone, Bone, Bone];
      const toe = limb.startsWith('leg') ? skeleton.bones.find((b) => b.name === `ball_${s}`) : undefined;
      if (toe) this.toes[limb] = toe;
    }
  }

  /** A limb's three joints in the world. */
  pose(limb: LimbId): LimbPose | null {
    const b = this.bones[limb];
    return b ? { root: b[0].getWorldPosition(new Vector3()), mid: b[1].getWorldPosition(new Vector3()), end: b[2].getWorldPosition(new Vector3()) } : null;
  }

  /** Where a limb's end (the ankle, the wrist) is in the world. */
  end(limb: LimbId): Vector3 | null {
    return this.bones[limb]?.[2].getWorldPosition(new Vector3()) ?? null;
  }

  /** The limb's root (the hip joint, the shoulder) in the world. */
  root(limb: LimbId): Vector3 | null {
    return this.bones[limb]?.[0].getWorldPosition(new Vector3()) ?? null;
  }

  /** A capsule of one limb now (engine/bodyContact.ts; after its update()). */
  capsule(limb: LimbId, part: Capsule['part']): Capsule | null {
    return this.contact?.capsules.find((c) => c.part === part && c.side === limb.slice(-1)) ?? null;
  }

  /** A limb bent so that its end is at `goal` (two bones; the foot or hand keeps its turn), its middle joint towards `pole`. */
  bend(limb: LimbId, goal: Vector3, pole?: Vector3): void {
    const bones = this.bones[limb];
    const now = this.pose(limb);
    const toe = this.toes[limb]?.getWorldPosition(new Vector3()).sub(now?.end ?? goal);
    const to = now && bendTwoBone(now, goal, pole, toe);
    if (!bones || !now || !to) return;
    const [a, b, c] = bones;
    const turn = c.getWorldQuaternion(new Quaternion());
    const swing = (bone: Bone, from: Vector3, dir: Vector3): void => {
      this.setTurn(bone, new Quaternion().setFromUnitVectors(from.normalize(), dir.normalize()).multiply(bone.getWorldQuaternion(new Quaternion())));
    };
    swing(a, now.mid.sub(now.root), to.mid.clone().sub(to.root));
    const knee = b.getWorldPosition(new Vector3());
    swing(b, c.getWorldPosition(new Vector3()).sub(knee), to.end.sub(knee));
    this.setTurn(c, turn);
    this.contact?.update();
  }

  /** A whole limb turned about its root. */
  turn(limb: LimbId, q: Quaternion): void {
    const a = this.bones[limb]?.[0];
    if (!a) return;
    this.setTurn(a, q.clone().multiply(a.getWorldQuaternion(new Quaternion())));
    this.contact?.update();
  }

  /** A limb turned about its root so that its middle joint moves by `push`. */
  swing(limb: LimbId, push: Vector3): void {
    const p = this.pose(limb);
    if (!p) return;
    const k = p.mid.sub(p.root);
    this.turn(limb, new Quaternion().setFromUnitVectors(k.clone().normalize(), k.clone().add(push).normalize()));
  }

  /** The trunk leaned forward by `deg` over its three joints, about `left` (world); the hands stay where they are. */
  lean(deg: number, left: Vector3): void {
    const hands = (['arm_l', 'arm_r'] as const).map((a) => [a, this.end(a)] as const);
    const q = new Quaternion().setFromAxisAngle(left, (deg * Math.PI) / 180 / Math.max(1, this.spine.length));
    for (const b of this.spine) this.setTurn(b, q.clone().multiply(b.getWorldQuaternion(new Quaternion())));
    for (const [a, at] of hands) if (at) this.bend(a, at);
  }

  /** Ends moved with the body put back where the clip had them (the feet planted; the hands where they hold). */
  plant(shift: Vector3, feet: boolean, hands: boolean): void {
    for (const s of ['l', 'r'] as const) for (const limb of [feet ? (`leg_${s}` as const) : null, hands ? (`arm_${s}` as const) : null]) {
      const end = limb && this.end(limb);
      if (limb && end) this.bend(limb, end.sub(shift));
    }
  }

  /** Everything bent straight again (before the next pose). */
  undo(): void {
    for (let i = this.bent.length - 1; i >= 0; i--) this.bent[i]!.bone.quaternion.copy(this.bent[i]!.rest);
    this.bent.length = 0;
  }

  private setTurn(bone: Bone, world: Quaternion): void {
    this.bent.push({ bone, rest: bone.quaternion.clone() });
    bone.quaternion.copy(bone.parent!.getWorldQuaternion(new Quaternion()).invert().multiply(world));
    bone.updateMatrixWorld(true);
  }
}

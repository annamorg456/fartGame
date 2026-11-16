// One hand prop per character (SPEC §7.4): the phone or the book (follow-up #45, SPEC §49.3: also the lipstick or the
// brush, and the choice can be keyed with `character.handProp`, an index into HAND_PROP_CHOICES), parented to the
// holding hand bone at its socket (handSockets.ts). `auto` follows the clip's metadata (`holds`); a manual choice shows
// the prop in the clip's hand (right by default) and the pose runtime closes that hand with the grip overlay.
import { type Bone, type Group, Quaternion, type Skeleton, Vector3 } from 'three';
import { type Hand, socketMatrix } from './handSockets.ts';
import { buildHandProp, HANGING, type HandPropKind } from './props.ts';

export type HandPropChoice = 'auto' | 'none' | HandPropKind;
/** In this order for good: the keyed `character.handProp` stores an index into it (new kinds are appended). */
export const HAND_PROP_CHOICES: readonly HandPropChoice[] = ['auto', 'none', 'phone', 'book', 'lipstick', 'brush', 'pendulum', 'sock', 'tshirt', 'boxers'];

const own = new Quaternion();
const turn = new Quaternion();
const swingQ = new Quaternion();
const axis = new Vector3();
const UP = new Vector3(0, 1, 0);
const FRONT = new Vector3(0, 0, 1);

export interface Holding {
  prop: HandPropKind;
  hand: Hand;
}

export class HandPropSlot {
  private current: Holding | null = null;
  private object: Group | null = null;

  constructor(private readonly skeleton: Skeleton, private readonly bones: Map<string, Bone>) {}

  get holding(): Holding | null {
    return this.current;
  }

  set(next: Holding | null): void {
    if (next?.prop === this.current?.prop && next?.hand === this.current?.hand) return;
    this.detach();
    this.current = next;
    if (next) this.attach(next);
  }

  /**
   * Follow-up #61: a hanging prop (the pendulum, the laundry) points its `hang` group straight down and swings it side
   * to side at scene time `t` (pure in t: renders stay the same); after the pose, the hand bones placed.
   */
  swing(t: number): void {
    const spec = this.current ? HANGING[this.current.prop] : undefined;
    const hang = spec ? this.object?.getObjectByName('hang') : undefined;
    if (!spec || !hang || !this.object) return;
    this.object.updateWorldMatrix(true, false);
    this.object.getWorldQuaternion(own);
    // Facing: the prop's palm-out axis flattened (the hang group's plane then faces along it).
    axis.set(0, 0, 1).applyQuaternion(own).setY(0);
    const yaw = axis.lengthSq() > 1e-6 ? Math.atan2(axis.x, axis.z) : 0;
    turn.setFromAxisAngle(UP, yaw);
    swingQ.setFromAxisAngle(FRONT, spec.swing * Math.sin((2 * Math.PI * t) / spec.period));
    hang.quaternion.copy(own.invert().multiply(turn).multiply(swingQ));
  }

  /** Re-measures the socket (after joint offsets changed the bind pose). */
  refresh(): void {
    if (!this.current || !this.object) return;
    const matrix = socketMatrix(this.skeleton, this.current.hand, this.current.prop);
    if (matrix) matrix.decompose(this.object.position, this.object.quaternion, this.object.scale);
  }

  dispose(): void {
    this.detach();
    this.current = null;
  }

  private attach(holding: Holding): void {
    const bone = this.bones.get(`hand_${holding.hand}`);
    const matrix = socketMatrix(this.skeleton, holding.hand, holding.prop);
    if (!bone || !matrix) return;
    const object = buildHandProp(holding.prop);
    matrix.decompose(object.position, object.quaternion, object.scale);
    const entityId: unknown = bone.userData.entityId;
    if (entityId !== undefined) object.traverse((node) => { node.userData.entityId = entityId; });
    bone.add(object);
    this.object = object;
  }

  private detach(): void {
    if (!this.object) return;
    this.object.removeFromParent();
    this.object.traverse((node) => {
      if ('geometry' in node && node.geometry && typeof (node.geometry as { dispose?: () => void }).dispose === 'function') {
        (node.geometry as { dispose(): void }).dispose();
      }
    });
    this.object = null;
  }
}

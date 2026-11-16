// Contact candidates of one character in the live scene (FLESH1, SPEC §39.2): the floor, the surface it is attached to
// (seat or mattress plane at the attach point, plus the backrest), and the bodies and hands of the other characters
// near it (body proxy capsules as spheres; characters stacked on this one press with their weight). The soft-tissue
// runtime keeps the deepest 8. CLIP2 (SPEC §41): hair-only planes, the pillow under the head of a character lying on a
// bed. No React.
import { Matrix4, type Object3D, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { bedSupport, isBedAsset } from '../../blanket/model.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Capsule } from '../../character/proxy/capsules.ts';
import { capsuleSpheres, type ContactPrimitive } from '../../character/softTissue/contacts.ts';
import type { CharacterEntity, Entity, Id, SceneDoc } from '../../document/types.ts';
import { isBedActionAnchor, ROOM_ANCHOR_PREFIX, surfaceInFrame } from '../../interaction/anchors.ts';
import type { AttachmentTarget } from '../../interaction/attachment/model.ts';
import { attachSpace, effectiveTarget } from '../../interaction/attachment/resolve.ts';
import { anchorContactPlanes } from '../../interaction/contacts/anchorPlanes.ts';
import { pillowPlane } from '../../interaction/contacts/hairPush.ts';
import { anchorOf } from '../anchors/anchorWorld.ts';
import { targetCaster } from '../fit/fitSupport.ts';
import { attachFrameOf, targetMatrixOf } from '../gizmo/attachmentSpace.ts';
import { rootOf } from '../objects.ts';
import { squishBias, weightAbove } from '../../stacking/struggle.ts';

type Vec3 = [number, number, number];

/** Extra radius of a hand (pressing, holding), in metres. S3: a body on top presses with the weight it carries (squishBias). */
const HAND_PRESS = 0.008;
/** Other characters further than this (pelvis to pelvis) are skipped. */
const NEAR = 2.5;

const P = new Vector3();
const N = new Vector3();
const space = new Matrix4();

const FLOOR: ContactPrimitive = { kind: 'plane', point: [0, 0, 0], normal: [0, 1, 0], radius: 0, extent: 1000, source: 'floor' };

function plane(m: Matrix4, local: Vec3, normal: Vec3, extent: number, source: string): ContactPrimitive {
  P.set(...local).applyMatrix4(m);
  N.set(...normal).transformDirection(m);
  return { kind: 'plane', point: [P.x, P.y, P.z], normal: [N.x, N.y, N.z], radius: 0, extent, source };
}

/** The surface plane (and backrest) of a character attached to furniture, a room anchor or an object surface. */
function attachmentPlanes(doc: SceneDoc, entity: CharacterEntity): ContactPrimitive[] {
  const attachment = entity.attachment;
  if (!attachment || attachment.target.type === 'character') return [];
  // Free spots on the floor are covered by the floor plane; room anchors (wall lean, kneel spots) have their own frame.
  if (attachment.target.type === 'floor' && !attachment.anchor.startsWith(ROOM_ANCHOR_PREFIX)) return [];
  const live = targetMatrixOf(attachment);
  if (!live) return [];
  attachSpace(effectiveTarget(attachment, live), attachFrameOf(attachment), space);
  const def = anchorOf(doc, attachment);
  if (def && isBedActionAnchor(def.type)) return [];
  if (!def) return [plane(space, [0, 0, 0], [0, 1, 0], 0.5, 'surface')];
  // Film fix F08: a head box's notch backrest is no contact plane (anchorPlanes.ts).
  return anchorContactPlanes(def, surfaceInFrame(def, attachment.pose)).map((p) => plane(space, p.point, p.normal, p.extent, p.source));
}

/** Is `other` resting on `self` (directly or through characters stacked in between)? */
function stackedOn(doc: SceneDoc, other: Id, self: Id): boolean {
  let id: Id | undefined = other;
  for (let i = 0; i < 8 && id; i++) {
    const e: Entity | undefined = doc.entities[id];
    const target: AttachmentTarget | undefined = e?.kind === 'character' ? e.attachment?.target : undefined;
    if (target?.type !== 'character') return false;
    if (target.id === self) return true;
    id = target.id;
  }
  return false;
}

export const centerOf = (capsules: readonly Capsule[]): Vec3 | null => {
  const pelvis = capsules.find((c) => c.id === 'pelvis');
  return pelvis ? [(pelvis.a[0] + pelvis.b[0]) / 2, (pelvis.a[1] + pelvis.b[1]) / 2, (pelvis.a[2] + pelvis.b[2]) / 2] : null;
};

const HAND_A = new Vector3();
const HAND_B = new Vector3();

function handSpheres(runtime: CharacterRuntime, id: Id): ContactPrimitive[] {
  const out: ContactPrimitive[] = [];
  const scale = runtime.root.getWorldScale(P).y || 1;
  for (const side of ['l', 'r'] as const) {
    const hand = runtime.boneWorld(`hand_${side}`);
    const finger = runtime.boneWorld(`middle_01_${side}`);
    if (!hand) continue;
    const a = hand.getWorldPosition(HAND_A);
    const b = finger ? finger.getWorldPosition(HAND_B) : HAND_B.copy(a);
    const c = a.lerp(b, 0.6);
    out.push({ kind: 'sphere', point: [c.x, c.y, c.z], normal: [0, 1, 0], radius: 0.04 * scale + HAND_PRESS, extent: 0, source: `hand:${id}:${side}` });
  }
  return out;
}

/** Other characters further than this (pelvis to pelvis) give no contacts (PERF6: the neighbour grid's cell). */
export const CONTACT_NEAR = NEAR;

/**
 * Every candidate for character `id`: the floor, its attachment surfaces, and the nearby characters' bodies and hands.
 * `capsules` holds this frame's world capsules of every character. PERF6: `near` (nearbyCharacters with CONTACT_NEAR,
 * once per frame) skips the far characters before the per-pair test, which still decides.
 */
export function contactCandidates(doc: SceneDoc, id: Id, capsules: ReadonlyMap<Id, readonly Capsule[]>, runtimes: ReadonlyMap<Id, CharacterRuntime>,
  near?: ReadonlySet<Id>): ContactPrimitive[] {
  const entity = doc.entities[id];
  const self = capsules.get(id);
  if (entity?.kind !== 'character' || !self) return [];
  const out: ContactPrimitive[] = [FLOOR, ...attachmentPlanes(doc, entity)];
  // Follow-up #47: with the head inside a box the lid and the walls are between it and whoever sits on the box: the
  // woman on the hole pushed his hair through the glass (and it jumped as her contacts came and went).
  if (headInBox(doc, entity)) return out;
  const center = centerOf(self);
  for (const [otherId, other] of capsules) {
    if (otherId === id || (near && !near.has(otherId))) continue;
    const c = centerOf(other);
    if (center && c && Math.hypot(c[0] - center[0], c[1] - center[1], c[2] - center[2]) > NEAR) continue;
    // S3 (§29.7): the more characters a body on top carries, the deeper the squished bottom compresses.
    const press = stackedOn(doc, otherId, id) ? squishBias(1 + weightAbove(doc, otherId)) : 0;
    out.push(...capsuleSpheres(other, self, `body:${otherId}`, press));
    const runtime = runtimes.get(otherId);
    if (runtime) out.push(...handSpheres(runtime, otherId));
  }
  return out;
}

const bedInverse = new Matrix4();
const boxInverse = new Matrix4();
const DOWN: Vec3 = [0, -1, 0];
/** Follow-up #47: the head boxes' wall thickness (the BOX1 builder's default). */
const BOX_WALL = 0.018;

/** Follow-up #47: does the character lie with its head inside a box (an anchor with `headInside`)? */
function headInBox(doc: SceneDoc, entity: CharacterEntity): boolean {
  const attachment = entity.attachment;
  return attachment?.target.type === 'object' && !!anchorOf(doc, attachment)?.headInside;
}

/**
 * Follow-up #47: the hair planes of a head inside a box: what the head rests on (the first upward surface straight down
 * from the head's centre: the head cushion, else the inner floor), then the inner walls nearest first (not the neck
 * notch's side). The shader takes the first two (MAX_PUSH_PLANES), the hair chains all of them.
 */
function headBoxPlanes(entity: CharacterEntity, box: Object3D, dims: readonly number[], head: Vec3): ContactPrimitive[] {
  const attachment = entity.attachment;
  if (!attachment) return [];
  const out: ContactPrimitive[] = [];
  const rest = targetCaster(attachment).cast(head, DOWN, 0.5).find((h) => h.normal[1] > 0.5);
  if (rest) out.push({ kind: 'plane', point: rest.point, normal: [0, 1, 0], radius: 0, extent: 0.14, source: 'box-floor' });
  box.updateWorldMatrix(true, false);
  boxInverse.copy(box.matrixWorld).invert();
  P.set(...head).applyMatrix4(boxInverse);
  const hx = (dims[0] ?? 0.42) / 2 - BOX_WALL;
  const hz = (dims[2] ?? 0.46) / 2 - BOX_WALL;
  const walls: Array<{ gap: number; point: Vec3; normal: Vec3 }> = [
    { gap: hx - P.x, point: [hx, P.y, P.z], normal: [-1, 0, 0] },
    { gap: hz - P.z, point: [P.x, P.y, hz], normal: [0, 0, -1] },
    { gap: P.z + hz, point: [P.x, P.y, -hz], normal: [0, 0, 1] },
  ];
  walls.sort((a, b) => a.gap - b.gap);
  for (const w of walls) out.push(plane(box.matrixWorld, w.point, w.normal, 0.2, 'box-wall'));
  return out;
}

/**
 * CLIP2: hair-only planes of character `id` (world): the pillow under its head when it lies on (is attached to) a bed
 * with pillows; follow-up #47: the cushion and the walls round a head inside a box. Empty otherwise.
 */
export function hairPlanes(doc: SceneDoc, id: Id, capsules: readonly Capsule[]): ContactPrimitive[] {
  const entity = doc.entities[id];
  const target = entity?.kind === 'character' ? entity.attachment?.target : undefined;
  if (target?.type !== 'object') return [];
  const prop = doc.entities[target.id];
  const asset = prop?.kind === 'prop' ? useAssets.getState().registry?.get(prop.assetId) : undefined;
  const bed = rootOf(target.id);
  const head = capsules.find((c) => c.id === 'head');
  if (asset?.hollow && bed && head && headInBox(doc, entity as CharacterEntity)) {
    return headBoxPlanes(entity as CharacterEntity, bed, asset.dimensions ?? [], [(head.a[0] + head.b[0]) / 2, (head.a[1] + head.b[1]) / 2, (head.a[2] + head.b[2]) / 2]);
  }
  if (!asset || !isBedAsset(asset.tags) || !bed || !head) return [];
  const support = bedSupport(asset.id, asset.dimensions);
  bed.updateWorldMatrix(true, false);
  bedInverse.copy(bed.matrixWorld).invert();
  P.set((head.a[0] + head.b[0]) / 2, (head.a[1] + head.b[1]) / 2, (head.a[2] + head.b[2]) / 2).applyMatrix4(bedInverse);
  const local = pillowPlane(support, [P.x, P.y, P.z]);
  return local ? [plane(bed.matrixWorld, local.point, local.normal, local.extent, 'pillow')] : [];
}

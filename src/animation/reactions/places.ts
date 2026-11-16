// QR7 (SPEC §43.7): where a character's nose and hips are at a scene time, estimated from the document alone (so the
// exposure stays a pure function of the document and re-times when anything moves): the evaluated transform of a free
// character, else its attach frame on the evaluated target (furniture: the auto or predefined frame and the Placement;
// another character: its estimated hips), plus a per-posture offset from the root or the seat point to the hips and the
// nose (an average adult; body height scales it). Lying families put the nose near the frame (the anchors sit at the
// head). Not the posed skeleton: within ~15 cm, enough for the smell. three.js math only.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Posture } from '../../assets/manifest.ts';
import type { CharacterEntity, Entity, Id, SceneDoc } from '../../document/types.ts';
import type { Attachment, AttachmentPose, AutoFrame } from '../../interaction/attachment/model.ts';
import { attachSpace, effectiveTarget, placementMatrix } from '../../interaction/attachment/resolve.ts';
import { evaluateEntity } from '../timeline/evaluate.ts';

export type Vec3 = [number, number, number];

export interface BodyPlace {
  nose: Vec3;
  /** Where a fart leaves (the pelvis, 12 cm behind and 5 cm down, like the default event bone offset). */
  hips: Vec3;
  /** World facing (the root's rotation). */
  quaternion: [number, number, number, number];
}

export interface PlaceLookup {
  /** The attach frame of a furniture attachment (auto or predefined anchor), or null. */
  frameOf: (attachment: Attachment) => AutoFrame | null;
  /** The base posture of a free character at t (null: standing). */
  postureOf: (id: Id, t: number) => Posture | null;
}

/** Root-space offsets of a free character's hips and nose per posture (m, Y up, Z forward). */
const FREE: Readonly<Record<Posture, { hips: Vec3; nose: Vec3 }>> = {
  stand: { hips: [0, 0.95, 0], nose: [0, 1.58, 0.1] },
  sit: { hips: [0, 0.5, -0.05], nose: [0, 1.2, 0.08] },
  kneel: { hips: [0, 0.55, -0.1], nose: [0, 1.15, 0.08] },
  lie_back: { hips: [0, 0.12, 0], nose: [0, 0.2, 0.75] },
  lie_front: { hips: [0, 0.12, 0], nose: [0, 0.25, 0.75] },
  lie_side: { hips: [0, 0.2, 0], nose: [0, 0.25, 0.75] },
  stacked: { hips: [0, 0.5, -0.05], nose: [0, 1.2, 0.08] },
};

/** Attach-frame offsets of the hips and the nose per attachment pose (from the seat point the frame holds). */
const ATTACHED: Readonly<Record<AttachmentPose, { hips: Vec3; nose: Vec3 }>> = {
  sit: { hips: [0, 0.1, 0], nose: [0, 0.78, 0.08] },
  'sit-cross-legged': { hips: [0, 0.1, 0], nose: [0, 0.75, 0.08] },
  'sit-legs-dangling': { hips: [0, 0.1, 0], nose: [0, 0.78, 0.08] },
  'crouch-inside': { hips: [0, 0.1, 0], nose: [0, 0.7, 0.1] },
  'lay-back': { hips: [0, 0.1, -0.6], nose: [0, 0.2, 0] },
  'lay-front': { hips: [0, 0.1, -0.6], nose: [0, 0.25, 0] },
  'lay-side': { hips: [0, 0.15, -0.6], nose: [0, 0.22, 0] },
  kneel: { hips: [0, 0.55, -0.1], nose: [0, 1.15, 0.08] },
  'stand-on': { hips: [0, 0.95, 0], nose: [0, 1.58, 0.1] },
  lean: { hips: [0, -0.45, 0.12], nose: [0, 0.2, 0.18] },
};
const FART_OFFSET: Vec3 = [0, -0.05, -0.12];

const DEG = Math.PI / 180;
const ONE = new Vector3(1, 1, 1);

function entityMatrix(e: Entity): Matrix4 {
  const { position, rotationDeg, scale } = e.transform;
  const q = new Quaternion().setFromEuler(new Euler(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG));
  return new Matrix4().compose(new Vector3(...position), q, new Vector3(...scale));
}

/** Body height scale of a character (its Height slider, a multiplier around 1). */
function heightScale(c: CharacterEntity): number {
  const h = c.body?.height;
  return typeof h === 'number' && Number.isFinite(h) ? Math.min(1.25, Math.max(0.8, h)) : 1;
}

/** The world frame (matrix without scale) a character's offsets are measured in, and the pose family offsets. */
function frameOf(doc: SceneDoc, id: Id, t: number, look: PlaceLookup, depth: number): { m: Matrix4; offsets: { hips: Vec3; nose: Vec3 }; k: number } | null {
  const raw = doc.entities[id];
  if (raw?.kind !== 'character') return null;
  const shown = evaluateEntity(raw, doc.timeline.tracks[id], t);
  if (shown.kind !== 'character') return null;
  const k = heightScale(shown);
  const a = shown.attachment;
  if (a && a.target.type !== 'floor' && depth < 6) {
    const offsets = ATTACHED[a.pose] ?? ATTACHED.sit;
    if (a.target.type === 'character') {
      // On another character: the frame sits on its estimated hips, facing its way (stack anchors are bones).
      const below = frameOf(doc, a.target.id, t, look, depth + 1);
      if (!below) return null;
      const hips = new Vector3(...below.offsets.hips).multiplyScalar(below.k).applyMatrix4(below.m);
      const q = new Quaternion().setFromRotationMatrix(below.m);
      const m = new Matrix4().compose(hips.add(new Vector3(0, 0.15, 0)), q, ONE).multiply(placementMatrix(a));
      return { m, offsets, k };
    }
    const target = doc.entities[a.target.id];
    if (!target) return null;
    const live = entityMatrix(evaluateEntity(target, doc.timeline.tracks[target.id], t));
    const space = attachSpace(effectiveTarget(a, live), look.frameOf(a));
    return { m: space.multiply(placementMatrix(a)), offsets, k };
  }
  const posture = look.postureOf(id, t) ?? 'stand';
  const m = entityMatrix(shown);
  const p = new Vector3();
  const q = new Quaternion();
  m.decompose(p, q, new Vector3());
  return { m: new Matrix4().compose(p, q, ONE), offsets: FREE[posture] ?? FREE.stand, k };
}

/** The nose and hips of character `id` at t, or null when it is missing. */
export function placeAt(doc: SceneDoc, id: Id, t: number, look: PlaceLookup): BodyPlace | null {
  const f = frameOf(doc, id, t, look, 0);
  if (!f) return null;
  const nose = new Vector3(...f.offsets.nose).multiplyScalar(f.k).applyMatrix4(f.m);
  const hips = new Vector3(...f.offsets.hips).multiplyScalar(f.k).add(new Vector3(...FART_OFFSET)).applyMatrix4(f.m);
  const q = new Quaternion().setFromRotationMatrix(f.m);
  return { nose: [nose.x, nose.y, nose.z], hips: [hips.x, hips.y, hips.z], quaternion: [q.x, q.y, q.z, q.w] };
}

// QR3 (SPEC §43.3): the root blend of an automatic transition (animation/polish/transitions.ts), in AttachmentSync
// right after an attached character was placed: after a free → attached key the root comes from the spot it stood on
// (sitting down: it turns and backs onto the seat), before an attached → free key it goes to the spot it will stand
// on (standing up, hopping off). The free spot is the document's (transform keys, else the attach key's transform).
// Spots more than 1.5 m apart keep the old jump (a glide that far would look worse). No React.
import { Euler, type Object3D, Quaternion, Vector3 } from 'three';
import { rootBlendAt, type Transition } from '../../animation/polish/transitions.ts';
import { sampleStep, sampleTransform } from '../../animation/timeline/sample.ts';
import type { KeyTransform } from '../../animation/timeline/model.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { transitionsOf } from './transitionsOf.ts';

const MAX_DISTANCE = 1.5;
const DEG = Math.PI / 180;
const free = new Vector3();
const freeQ = new Quaternion();
const euler = new Euler();

/** Where the character stands free around a transition (before a key toward attached, at it toward free). */
function freeSpot(raw: SceneDoc, id: Id, tr: Transition): KeyTransform | null {
  const entity = raw.entities[id];
  const tracks = raw.timeline.tracks[id];
  if (entity?.kind !== 'character') return null;
  const t = tr.root?.toward === 'attached' ? tr.key - 1e-4 : tr.key;
  const keyed = tracks?.transformKeys?.length ? sampleTransform(tracks.transformKeys, t) : undefined;
  if (keyed) return keyed;
  const value = sampleStep(tracks?.attachKeys, t);
  if (value && !value.attachment) return value.transform;
  return entity.transform;
}

/** Blends an attached character's placed root with its free spot while a transition's root blend runs. */
export function applyTransitionRoot(id: Id, raw: SceneDoc, t: number, group: Object3D, sizeScale: number): void {
  const list = transitionsOf(raw, id);
  if (list.length === 0) return;
  const hit = rootBlendAt(list, t);
  if (!hit?.transition.root) return;
  const spot = freeSpot(raw, id, hit.transition);
  if (!spot) return;
  free.set(spot.position[0], spot.position[1], spot.position[2]);
  if (Math.hypot(free.x - group.position.x, free.z - group.position.z) > MAX_DISTANCE * Math.max(0.5, sizeScale)) return;
  const r = spot.rotationDeg;
  freeQ.setFromEuler(euler.set(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'XYZ'));
  // u = 0 at the free spot when blending toward the attachment, at the placement when blending toward free.
  const u = hit.transition.root.toward === 'attached' ? 1 - hit.u : hit.u;
  group.position.lerp(free, u);
  group.quaternion.slerp(freeQ, u);
  group.position.y += hit.lift * sizeScale;
}

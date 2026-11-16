// Applies the Contact fix layer (SPEC §41, CLIP1) in the live scene: after a character is posed, placed and adapted
// to its bed action (AttachmentSync), the layer sampled at the playhead turns its bones by their stored offsets (in
// the parent's space) and moves the pelvis, before anything stacked on it resolves. The scan bypasses it (it measures
// the animation itself); a run's verify pass previews the new keys before they are written. No React.
import { Quaternion, Vector3 } from 'three';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { type ContactFixLayer, sampleContactFix } from '../../interaction/contacts/layer.ts';
import { quatOfRotVec } from '../../interaction/contacts/limbIk.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

export const contactFixState = {
  /** The scan measures the animation without the layer. */
  bypass: false,
  /** Layers shown instead of the stored ones (Fix clipping's verify pass). */
  preview: new Map<Id, ContactFixLayer | null>(),
};

const q = new Quaternion();
const p = new Vector3();

/** The layer of a character as applied now (preview first). */
export function activeLayer(id: Id): ContactFixLayer | undefined {
  if (contactFixState.preview.has(id)) return contactFixState.preview.get(id) ?? undefined;
  return docs.store.getState().doc.timeline.tracks[id]?.contactFix;
}

/** Turns the bones and moves the pelvis of one character by its layer at scene time t. */
export function applyContactFix(id: Id, t: number): void {
  if (contactFixState.bypass) return;
  const layer = activeLayer(id);
  if (!layer) return;
  const fix = sampleContactFix(layer, t);
  const runtime = characterRuntimes.get(id);
  if (!fix || !runtime) return;
  for (const [bone, v] of Object.entries(fix.bones)) {
    const node = runtime.boneWorld(bone);
    if (node) node.quaternion.premultiply(quatOfRotVec(v, q));
  }
  const pelvis = runtime.boneWorld('pelvis');
  if (pelvis?.parent && (fix.root[0] !== 0 || fix.root[1] !== 0 || fix.root[2] !== 0)) {
    pelvis.parent.updateWorldMatrix(true, false);
    pelvis.getWorldPosition(p).add(new Vector3(...fix.root));
    pelvis.position.copy(pelvis.parent.worldToLocal(p));
  }
  runtime.root.updateMatrixWorld(true);
}

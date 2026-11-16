// Leash commands (SPEC §49.4): edit a leash's lead and link lengths, and set where its handle is over time (step keys:
// a hand, a point on a prop, or free). One undo step each; slider drags coalesce. Putting the cuffs on someone else's
// wrists is the prank holder command (`holdPrank`, socket 'wrists').
import type { Draft } from 'immer';
import type { HoseEndKey } from '../../interaction/pranks/gasMask/model.ts';
import { cleanLeashKeys, clampLeashLength, clampLinkLength, type LeashSettings } from '../../interaction/pranks/leash/model.ts';
import type { Command } from '../store.ts';
import type { Id, PropEntity, SceneDoc, Transform } from '../types.ts';

export type LeashPatch = Partial<Pick<LeashSettings, 'length' | 'linkLength'>>;

/** Applies a patch to leash settings (non-finite values are ignored, lengths clamped to their ranges). */
export function applyLeashPatch(leash: LeashSettings | Draft<LeashSettings>, patch: LeashPatch): void {
  if (patch.length !== undefined && Number.isFinite(patch.length)) leash.length = clampLeashLength(patch.length);
  if (patch.linkLength !== undefined && Number.isFinite(patch.linkLength)) leash.linkLength = clampLinkLength(patch.linkLength);
}

function leashProp(doc: Draft<SceneDoc>, id: Id): Draft<PropEntity> | null {
  const e = doc.entities[id];
  return e?.kind === 'prop' && e.prank?.kind === 'leash' && e.prank.leash ? e : null;
}

export const setLeash: Command<{ id: Id; patch: LeashPatch; label: string; coalesce?: string }> = {
  type: 'leash/set',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, patch }) => {
    const leash = leashProp(doc, id)?.prank?.leash;
    if (leash) applyLeashPatch(leash, patch);
  },
};

/**
 * Replaces the handle's keys (sorted, one per time; keys on missing items or on the handle itself are dropped).
 * `transform` optionally moves the handle prop in the same step (where a free handle now rests).
 */
export const setLeashKeys: Command<{ id: Id; keys: HoseEndKey[]; label: string; transform?: Partial<Transform> }> = {
  type: 'leash/keys',
  label: ({ label }) => label,
  apply: (doc, { id, keys, transform }) => {
    const prop = leashProp(doc, id);
    const leash = prop?.prank?.leash;
    if (!prop || !leash) return;
    leash.keys = cleanLeashKeys(keys, (ref) => doc.entities[ref] !== undefined, id);
    if (transform?.position) prop.transform.position = [...transform.position];
    if (transform?.rotationDeg) prop.transform.rotationDeg = [...transform.rotationDeg];
  },
};

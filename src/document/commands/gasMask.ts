// Gas mask commands (SPEC §23.8, P7): edit a mask's hose, fit and take-off time, and set where its hose's free end is
// attached over time (step keys). Follow-up #45 (SPEC §49.3): the put-on time and where the mask is carried before it.
// One undo step each; slider drags coalesce.
import type { Draft } from 'immer';
import {
  clampLength, clampSpeed, FIT_OFFSET_RANGE, FIT_SCALE_RANGE, type GasMaskSettings, type HoseEndKey, type MaskFit, sortKeys,
} from '../../interaction/pranks/gasMask/model.ts';
import { isGasMaskStyle } from '../../interaction/pranks/model.ts';
import type { Command } from '../store.ts';
import type { Id, PropEntity, SceneDoc, Transform } from '../types.ts';

export type GasMaskPatch = Partial<Pick<GasMaskSettings, 'hoseLength' | 'speed' | 'translucent' | 'offAt' | 'onAt'>> & { fit?: Partial<MaskFit> };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const time = (v: number | null | undefined): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.max(0, v));

export function applyGasMaskPatch(mask: GasMaskSettings | Draft<GasMaskSettings>, patch: GasMaskPatch): void {
  if (patch.hoseLength !== undefined && Number.isFinite(patch.hoseLength)) mask.hoseLength = clampLength(patch.hoseLength);
  if (patch.speed !== undefined && Number.isFinite(patch.speed)) mask.speed = clampSpeed(patch.speed);
  if (patch.translucent !== undefined) mask.translucent = patch.translucent;
  if ('offAt' in patch) mask.offAt = time(patch.offAt);
  // §49.3: null = worn from the start; the field goes, so a mask without a put-on time stays as it was.
  if ('onAt' in patch) {
    const onAt = time(patch.onAt);
    if (onAt === null) delete mask.onAt;
    else mask.onAt = onAt;
  }
  const fit = patch.fit;
  if (fit) {
    if (fit.up !== undefined && Number.isFinite(fit.up)) mask.fit.up = clamp(fit.up, FIT_OFFSET_RANGE[0], FIT_OFFSET_RANGE[1]);
    if (fit.forward !== undefined && Number.isFinite(fit.forward)) mask.fit.forward = clamp(fit.forward, FIT_OFFSET_RANGE[0], FIT_OFFSET_RANGE[1]);
    if (fit.scale !== undefined && Number.isFinite(fit.scale)) mask.fit.scale = clamp(fit.scale, FIT_SCALE_RANGE[0], FIT_SCALE_RANGE[1]);
  }
}

function prankProp(doc: Draft<SceneDoc>, id: Id): Draft<PropEntity> | null {
  const e = doc.entities[id];
  return e?.kind === 'prop' && e.prank ? e : null;
}

export const setGasMask: Command<{ id: Id; patch: GasMaskPatch; label: string; coalesce?: string }> = {
  type: 'gasmask/set',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, patch }) => {
    const mask = prankProp(doc, id)?.prank?.mask;
    if (mask) applyGasMaskPatch(mask, patch);
  },
};

/**
 * Follow-up #32: swaps a worn mask's style (its asset); the material overrides go so the style's own colors show.
 * Hose, fit, take-off and captures stay.
 */
export const setGasMaskStyle: Command<{ id: Id; assetId: string; label: string }> = {
  type: 'gasmask/style',
  label: ({ label }) => label,
  apply: (doc, { id, assetId }) => {
    const prop = prankProp(doc, id);
    if (!prop || prop.prank?.kind !== 'gasmask' || !isGasMaskStyle(assetId) || prop.assetId === assetId) return;
    prop.assetId = assetId;
    prop.materials = {};
  },
};

/**
 * Replaces the free end's attach keys (sorted, one per time). `transform` optionally moves the end prop in the same
 * step (where a free end now rests).
 */
export const setHoseKeys: Command<{ id: Id; keys: HoseEndKey[]; label: string; transform?: Partial<Transform> }> = {
  type: 'gasmask/hose-keys',
  label: ({ label }) => label,
  apply: (doc, { id, keys, transform }) => {
    const prop = prankProp(doc, id);
    const hose = prop?.prank?.hose;
    if (!prop || !hose) return;
    hose.keys = keepRefs(doc, keys, id);
    if (transform?.position) prop.transform.position = [...transform.position];
    if (transform?.rotationDeg) prop.transform.rotationDeg = [...transform.rotationDeg];
  },
};

/** The keys whose targets may stay (sorted): existing entities other than the prop itself (and `also`). */
function keepRefs(doc: Draft<SceneDoc>, keys: readonly HoseEndKey[], self: Id, also?: Id | null): HoseEndKey[] {
  return sortKeys(keys).filter((k) => {
    const ref = k.target.type === 'bone' ? k.target.characterId : k.target.type === 'object' ? k.target.id : null;
    return !ref || (doc.entities[ref] !== undefined && ref !== self && ref !== also);
  });
}

/**
 * §49.3: replaces where the mask is carried before it goes on (sorted, one per time; never on itself or its own hose
 * end, which may ride on the mask). No keys remove the field. `transform` optionally moves the mask in the same step
 * (where a free mask now rests).
 */
export const setMaskCarry: Command<{ id: Id; keys: HoseEndKey[]; label: string; transform?: Partial<Transform> }> = {
  type: 'gasmask/carry-keys',
  label: ({ label }) => label,
  apply: (doc, { id, keys, transform }) => {
    const prop = prankProp(doc, id);
    const mask = prop?.prank?.mask;
    if (!prop || !mask) return;
    const kept = keepRefs(doc, keys, id, mask.endId);
    if (kept.length) mask.carry = kept;
    else delete mask.carry;
    if (transform?.position) prop.transform.position = [...transform.position];
    if (transform?.rotationDeg) prop.transform.rotationDeg = [...transform.rotationDeg];
  },
};

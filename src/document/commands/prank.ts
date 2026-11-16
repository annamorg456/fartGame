// Prank prop commands (SPEC §23, P4): edit a prank prop's settings, snap a cushion into a sit anchor's under slot (or
// free it), and hand a spray can / air freshener to a character or put the clothespin on a nose. One undo step each;
// slider drags coalesce. Triggers are events on the prop's Events row (timeline/events.ts `addEvents`).
import type { Draft } from 'immer';
import { type PrankHolder, type PrankSettings, SPRAY_DURATION_RANGE } from '../../interaction/pranks/model.ts';
import { PALETTE_IDS } from '../../particles/params.ts';
import { isParticlePresetId } from '../../particles/presets.ts';
import type { SoundBundle } from '../../audio/groups.ts';
import type { Command } from '../store.ts';
import { mergeSoundBundle } from './sounds.ts';
import type { CushionSeat, Id, PropEntity, SceneDoc, Transform } from '../types.ts';

export type PrankPatch = Partial<Pick<PrankSettings,
  'presetId' | 'palette' | 'sizeScale' | 'sound' | 'soundGroup' | 'seed' | 'autoTrigger' | 'hidden' | 'sprayDuration'>>;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Applies a patch to prank settings (invalid values are ignored, numbers clamped). */
export function applyPrankPatch(prank: PrankSettings | Draft<PrankSettings>, patch: PrankPatch): void {
  if (patch.presetId && isParticlePresetId(patch.presetId)) prank.presetId = patch.presetId;
  if (patch.palette && (PALETTE_IDS as readonly string[]).includes(patch.palette)) prank.palette = patch.palette;
  if (patch.sizeScale !== undefined && Number.isFinite(patch.sizeScale)) prank.sizeScale = clamp(patch.sizeScale, 0.25, 4);
  if (patch.sound !== undefined) prank.sound = patch.sound || null;
  if ('soundGroup' in patch) {
    if (patch.soundGroup) prank.soundGroup = patch.soundGroup;
    else delete prank.soundGroup;
  }
  if (patch.seed !== undefined && Number.isFinite(patch.seed)) prank.seed = Math.floor(clamp(patch.seed, 0, 2 ** 31 - 1));
  if (patch.autoTrigger !== undefined) prank.autoTrigger = patch.autoTrigger;
  if (patch.hidden !== undefined) prank.hidden = patch.hidden;
  if (patch.sprayDuration !== undefined && Number.isFinite(patch.sprayDuration)) {
    prank.sprayDuration = clamp(patch.sprayDuration, SPRAY_DURATION_RANGE[0], SPRAY_DURATION_RANGE[1]);
  }
}

function prankProp(doc: Draft<SceneDoc>, id: Id): Draft<PropEntity> | null {
  const e = doc.entities[id];
  return e?.kind === 'prop' && e.prank ? e : null;
}

export const setPrank: Command<{ ids: Id[]; patch: PrankPatch; label: string; coalesce?: string; bundle?: SoundBundle }> = {
  type: 'prank/set',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch, bundle }) => {
    mergeSoundBundle(doc, bundle);
    for (const id of ids) {
      const prop = prankProp(doc, id);
      if (prop?.prank) applyPrankPatch(prop.prank, patch);
    }
  },
};

/**
 * Snaps a cushion into an anchor's under slot (`seat`) or frees it (null). `transform` is its new world transform (the
 * viewport computes it from the furniture's world matrix; the cushion keeps following the furniture while seated). A
 * cushion already in that slot is freed in the same step: one cushion per under slot.
 */
export const placeCushion: Command<{ id: Id; seat: CushionSeat | null; transform?: Partial<Transform> }> = {
  type: 'prank/place-cushion',
  label: ({ seat }) => (seat ? 'Snap cushion to seat' : 'Free cushion'),
  apply: (doc, { id, seat, transform }) => {
    const prop = prankProp(doc, id);
    if (!prop?.prank || prop.prank.kind !== 'cushion') return;
    if (seat && doc.entities[seat.targetId]?.kind !== 'prop') return;
    if (seat) {
      for (const other of Object.values(doc.entities)) {
        if (other.kind !== 'prop' || other.id === id || other.prank?.kind !== 'cushion' || !other.prank.seat) continue;
        if (other.prank.seat.targetId === seat.targetId && other.prank.seat.anchor === seat.anchor) other.prank.seat = null;
      }
    }
    prop.prank.seat = seat ? { ...seat } : null;
    prop.parentId = seat ? seat.targetId : null;
    if (transform) {
      if (transform.position) prop.transform.position = [...transform.position];
      if (transform.rotationDeg) prop.transform.rotationDeg = [...transform.rotationDeg];
      if (transform.scale) prop.transform.scale = [...transform.scale];
    }
  },
};

/** Puts a held prop in a character's hand / the clothespin on a nose (`holder`), or drops it (null, at `transform`). */
export const holdPrank: Command<{ id: Id; holder: PrankHolder | null; transform?: Partial<Transform> }> = {
  type: 'prank/hold',
  label: ({ holder }) => (holder ? (holder.socket === 'nose' ? 'Put on nose' : 'Hand to character') : 'Drop prop'),
  apply: (doc, { id, holder, transform }) => {
    const prop = prankProp(doc, id);
    if (!prop?.prank) return;
    if (holder && doc.entities[holder.characterId]?.kind !== 'character') return;
    prop.prank.holder = holder ? { ...holder } : null;
    prop.parentId = holder ? holder.characterId : null;
    if (transform?.position) prop.transform.position = [...transform.position];
    if (transform?.rotationDeg) prop.transform.rotationDeg = [...transform.rotationDeg];
  },
};

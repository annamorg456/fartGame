// Which farts the gas mask's hose captures (SPEC §23.8, P7): a fart whose source is within 20 cm of the hose's free end,
// or whose character carries the end at the hips, while the mask is worn (follow-up #45: from its put-on time, `wornIn`).
// The attached case is a pure function of the
// document (the end's step keys at the fart's time); the distance case needs posed positions, so the caller decides it
// (the viewport measures it live and remembers the answer). Pure.
import type { SceneEvent } from '../../../animation/timeline/model.ts';
import type { Id, PropEntity, SceneDoc } from '../../../document/types.ts';
import { eventAmount } from '../../../particles/events.ts';
import { eventShape } from '../../../particles/shape.ts';
import { type Capture, captureTimes, wornIn } from './fill.ts';
import { endOnHipsOf, type GasMaskSettings, type HoseEndKey, transitTime, type Vec3 } from './model.ts';

/** Capture radius around the free end's opening (m). */
export const CAPTURE_RADIUS = 0.2;

/** The capture test of one fart: on the farter's hips, or the source within the radius of the opening. */
export function captureTest(o: { onHips: boolean; source: Vec3 | null; opening: Vec3 | null; radius?: number }): boolean {
  if (o.onHips) return true;
  if (!o.source || !o.opening) return false;
  const r = o.radius ?? CAPTURE_RADIUS;
  return Math.hypot(o.source[0] - o.opening[0], o.source[1] - o.opening[1], o.source[2] - o.opening[2]) <= r;
}

export interface MaskRef {
  maskId: Id;
  mask: GasMaskSettings;
  /** Who wears it (null: it lies free). */
  wearerId: Id | null;
  endId: Id | null;
  keys: readonly HoseEndKey[];
}

export interface FartRef {
  characterId: Id;
  event: SceneEvent;
}

/** Every gas mask of a document with its wearer and its free end's keys. */
export function gasMasks(doc: SceneDoc): MaskRef[] {
  const out: MaskRef[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop' || e.prank?.kind !== 'gasmask' || !e.prank.mask) continue;
    const endId = e.prank.mask.endId;
    const end = endId ? doc.entities[endId] : undefined;
    const keys = end?.kind === 'prop' && end.prank?.hose ? end.prank.hose.keys : [];
    const holder = e.prank.holder;
    out.push({ maskId: id, mask: e.prank.mask, wearerId: holder?.socket === 'face' ? holder.characterId : null, endId: end ? endId : null, keys });
  }
  return out;
}

/** The fart events on the characters' Events rows. */
export function fartEvents(doc: SceneDoc): FartRef[] {
  const out: FartRef[] = [];
  for (const [id, track] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[id]?.kind !== 'character') continue;
    for (const event of track.events ?? []) if (event.kind === 'fart') out.push({ characterId: id, event });
  }
  return out.sort((a, b) => a.event.t - b.event.t || a.event.id.localeCompare(b.event.id));
}

/** The distance decision for a fart that is not on the end's hips (true/false), or null when unknown. */
export type DistanceDecision = (mask: MaskRef, fart: FartRef) => boolean | null;

/** The captures of one mask (sorted by time). A fart is captured by the first mask (document order) that takes it. */
export function maskCaptures(mask: MaskRef, farts: readonly FartRef[], decide: DistanceDecision, taken?: Set<Id>): Capture[] {
  const out: Capture[] = [];
  if (!mask.wearerId || !mask.endId) return out;
  const transit = transitTime(mask.mask);
  for (const fart of farts) {
    const e = fart.event;
    if (taken?.has(e.id) || !wornIn(mask.mask, e.t)) continue;
    const onHips = endOnHipsOf(mask.keys, fart.characterId, e.t);
    if (!onHips && decide(mask, fart) !== true) continue;
    taken?.add(e.id);
    const colors = eventShape(e).colors;
    out.push({
      eventId: e.id, characterId: fart.characterId, t: e.t, ...captureTimes(e.t, transit), amount: eventAmount(e), palette: e.palette,
      ...(colors ? { colors } : {}), seed: e.seed,
    });
  }
  return out;
}

/** Captures of every mask, and which mask took each captured fart. */
export function allCaptures(doc: SceneDoc, decide: DistanceDecision): { byMask: Map<Id, Capture[]>; byEvent: Map<Id, Id> } {
  const farts = fartEvents(doc);
  const taken = new Set<Id>();
  const byMask = new Map<Id, Capture[]>();
  const byEvent = new Map<Id, Id>();
  for (const mask of gasMasks(doc)) {
    const list = maskCaptures(mask, farts, decide, taken);
    byMask.set(mask.maskId, list);
    for (const c of list) byEvent.set(c.eventId, mask.maskId);
  }
  return { byMask, byEvent };
}

/** The mask prop a hose end belongs to (or null). */
export function maskOfEnd(doc: SceneDoc, endId: Id): PropEntity | null {
  const end = doc.entities[endId];
  const maskId = end?.kind === 'prop' ? end.prank?.hose?.maskId : undefined;
  const mask = maskId ? doc.entities[maskId] : undefined;
  return mask?.kind === 'prop' && mask.prank?.kind === 'gasmask' ? mask : null;
}

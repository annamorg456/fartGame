// Bed actions in the evaluated scene (SPEC §28.4, §35, BL2): pure, called by evaluateDoc after the keys are sampled.
// A linked bed-action block acts as two step events, at its start and at its end:
//   - character: during the block it stands on the bed's get-in anchor (pose stand-on, followTarget on) and its
//     Pose-tab clip becomes the action's after-clip once the blend-in is over (hidden under the block); after the end it
//     keeps the after-clip and yaw. An explicit attachment key later than the latest event wins.
//   - blanket: inside the block the action's tracks override the blanket's own value (`'start'` = the value just before
//     the block); after the end the action's last value holds until the blanket's next own key, interpolating to it.
//     An own key inside the block or after the end (before t) wins.
import type { ClipBlock, EntityTracks, Keyframe } from '../animation/timeline/model.ts';
import { sampleNumber } from '../animation/timeline/sample.ts';
import type { BlanketEntity, CharacterEntity, Entity, Id, SceneDoc } from '../document/types.ts';
import type { Attachment } from '../interaction/attachment/model.ts';
import {
  actionTime, type BedAction, bedActionOfClip, type BedKey, blockEnd, clipSwitchTime,
} from './bedActions.ts';
import { coverAction } from './coverClips.ts';
import { clampBlanketParam } from './model.ts';

export interface LinkedBedBlock {
  characterId: Id;
  block: ClipBlock;
  action: BedAction;
  blanketId: Id;
  bedId: Id;
}

/** Every linked bed-action block whose blanket (and its bed) exists, sorted by start. */
export function linkedBedBlocks(doc: Pick<SceneDoc, 'entities' | 'timeline'>): LinkedBedBlock[] {
  const out: LinkedBedBlock[] = [];
  for (const [characterId, tracks] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[characterId]?.kind !== 'character') continue;
    for (const block of tracks.layers?.base ?? []) {
      const blanketId = block.linked?.blanketId;
      // BL3: under-the-covers clips with blanket tracks act on the blanket only (kind 'cover').
      const action = bedActionOfClip(block.clipId)
        ?? (blanketId ? coverAction(block.clipId, block.linked?.side ?? 'l', block.loop ? undefined : block.length * block.speed + block.offset) : null);
      const blanket = blanketId ? doc.entities[blanketId] : undefined;
      if (!action || !blanketId || blanket?.kind !== 'blanket' || !blanket.parentId) continue;
      if (doc.entities[blanket.parentId]?.kind !== 'prop') continue;
      out.push({ characterId, block, action, blanketId, bedId: blanket.parentId });
    }
  }
  return out.sort((a, b) => a.block.start - b.block.start);
}

/** The attachment a bed action puts its character in (during the block, or after it with the after-yaw). */
export function bedAttachment(entry: Pick<LinkedBedBlock, 'action' | 'bedId'>, after: boolean): Attachment {
  return {
    target: { type: 'object', id: entry.bedId }, anchor: entry.action.anchor, pose: 'stand-on',
    offset: [0, 0, 0], rotationDeg: { yaw: after ? entry.action.after.yaw : 0, pitch: 0, roll: 0 }, followTarget: true,
  };
}

const lastKeyAtOrBefore = <T>(keys: readonly Keyframe<T>[] | undefined, t: number): Keyframe<T> | undefined => {
  let found: Keyframe<T> | undefined;
  for (const k of keys ?? []) {
    if (k.t <= t + 1e-9) found = k;
    else break;
  }
  return found;
};

/** The latest event (start, or end once passed) of the latest block started at or before t. */
function activeAt<B extends { block: ClipBlock }>(entries: readonly B[], t: number): { entry: B; during: boolean; eventTime: number } | null {
  let entry: B | undefined;
  for (const e of entries) if (e.block.start <= t + 1e-9) entry = e;
  if (!entry) return null;
  const end = blockEnd(entry.block);
  const during = t < end - 1e-9;
  return { entry, during, eventTime: during ? entry.block.start : end };
}

/** Applies the character side of bed actions to an evaluated character (returns a new object when it changes). */
export function overlayCharacter(entity: CharacterEntity, tracks: EntityTracks | undefined, entries: readonly LinkedBedBlock[], t: number): CharacterEntity {
  const mine = entries.filter((e) => e.characterId === entity.id && e.action.kind !== 'cover');
  const active = activeAt(mine, t);
  if (!active) return entity;
  const key = lastKeyAtOrBefore(tracks?.attachKeys, t);
  if (key && key.t > active.eventTime + 1e-9) return entity;
  const { entry, during } = active;
  const out = structuredClone(entity);
  out.attachment = bedAttachment(entry, !during);
  if (!during || t >= clipSwitchTime(entry.block)) out.pose.clipId = entry.action.after.clipId;
  return out;
}

/**
 * The bed action a character is in at t (during the block, or after it while its end state holds) and the clip time
 * to read the action's adaptation windows at (held at the block end afterwards); null when none applies.
 */
export function bedStateAt(doc: Pick<SceneDoc, 'entities' | 'timeline'>, characterId: Id, t: number): { entry: LinkedBedBlock; local: number; during: boolean } | null {
  const active = activeAt(linkedBedBlocks(doc).filter((e) => e.characterId === characterId && e.action.kind !== 'cover'), t);
  if (!active) return null;
  const key = lastKeyAtOrBefore(doc.timeline.tracks[characterId]?.attachKeys, t);
  if (key && key.t > active.eventTime + 1e-9) return null;
  const { entry, during } = active;
  const local = actionTime(entry.block, during ? t : blockEnd(entry.block));
  return { entry, local: Math.min(local, entry.action.duration), during };
}

type BlanketKey = 'cover' | 'sideLiftL' | 'sideLiftR';
const BLANKET_KEYS: readonly BlanketKey[] = ['cover', 'sideLiftL', 'sideLiftR'];

interface BlanketContext {
  blanket: BlanketEntity;
  tracks: EntityTracks | undefined;
  entries: readonly LinkedBedBlock[];
}

function relevant(entries: readonly LinkedBedBlock[], blanketId: Id, param: BlanketKey): LinkedBedBlock[] {
  return entries.filter((e) => e.blanketId === blanketId
    && (param === 'cover' || (param === 'sideLiftL') === (e.action.side === 'l'))
    // BL3: a cover clip without a track for this param leaves it alone.
    && trackOf(e.action, param).length > 0);
}

function trackOf(action: BedAction, param: BlanketKey): readonly BedKey[] {
  return param === 'cover' ? action.blanketTracks.cover : action.blanketTracks.sideLift;
}

/** The action's track value at clip time `local`, with `'start'` resolved. */
export function sampleBedTrack(track: readonly BedKey[], local: number, start: number): number {
  const keys: Keyframe<number>[] = track.map((k) => ({ t: k.t, value: k.value === 'start' ? start : k.value, easing: k.easing ?? 'smooth' }));
  return sampleNumber(keys, local) ?? start;
}

/** The blanket's own value at t (its keys, else the document value). */
function ownValue(ctx: BlanketContext, param: BlanketKey, t: number): number {
  return sampleNumber(ctx.tracks?.params?.[`blanket.${param}`], t) ?? ctx.blanket[param];
}

/** The blanket param at t with bed actions applied (depth guards the recursion through earlier blocks). */
export function blanketValueAt(ctx: BlanketContext, param: BlanketKey, t: number, depth = 0): number {
  const own = ctx.tracks?.params?.[`blanket.${param}`];
  const entries = relevant(ctx.entries, ctx.blanket.id, param);
  const active = depth > 16 ? null : activeAt(entries, t);
  if (!active) return ownValue(ctx, param, t);
  const key = lastKeyAtOrBefore(own, t);
  if (key && key.t > active.eventTime + 1e-9) return ownValue(ctx, param, t);
  const { entry, during } = active;
  const track = trackOf(entry.action, param);
  const before = (): number => blanketValueAt(ctx, param, entry.block.start - 1e-4, depth + 1);
  if (during) return clampBlanketParam(param, sampleBedTrack(track, actionTime(entry.block, t), before()));
  // After the end: the action's final value, easing toward the blanket's next own key if there is one.
  const end = blockEnd(entry.block);
  const last = sampleBedTrack(track, actionTime(entry.block, end), before());
  const next = own?.find((k) => k.t > t);
  if (!next || next.t <= end) return clampBlanketParam(param, last);
  const u = Math.min(1, Math.max(0, (t - end) / (next.t - end)));
  return clampBlanketParam(param, last + (next.value - last) * u * u * (3 - 2 * u));
}

/** Applies bed actions to an evaluated blanket (new object when a value changes). */
export function overlayBlanket(blanket: BlanketEntity, source: BlanketEntity, tracks: EntityTracks | undefined, entries: readonly LinkedBedBlock[], t: number): BlanketEntity {
  if (!entries.some((e) => e.blanketId === blanket.id)) return blanket;
  const ctx: BlanketContext = { blanket: source, tracks, entries };
  let out: BlanketEntity | null = null;
  for (const param of BLANKET_KEYS) {
    if (!relevant(entries, blanket.id, param).some((e) => e.block.start <= t + 1e-9)) continue;
    const value = blanketValueAt(ctx, param, t);
    if (Math.abs(value - blanket[param]) < 1e-9) continue;
    out ??= { ...blanket };
    out[param] = value;
  }
  return out ?? blanket;
}

/**
 * The evaluated entities with bed actions applied: `evaluated` are the entities after key sampling, `source` the
 * document's own. Returns the same map when no bed action touches anything at t.
 */
export function applyBedActions(
  source: Pick<SceneDoc, 'entities' | 'timeline'>, evaluated: Readonly<Record<Id, Entity>>, t: number,
): Readonly<Record<Id, Entity>> {
  const entries = linkedBedBlocks(source);
  if (entries.length === 0) return evaluated;
  let out: Record<Id, Entity> | null = null;
  const set = (id: Id, e: Entity): void => {
    out ??= { ...evaluated };
    out[id] = e;
  };
  for (const id of new Set(entries.filter((e) => e.action.kind !== 'cover').map((e) => e.characterId))) {
    const e = evaluated[id];
    if (e?.kind !== 'character') continue;
    const next = overlayCharacter(e, source.timeline.tracks[id], entries, t);
    if (next !== e) set(id, next);
  }
  for (const id of new Set(entries.map((e) => e.blanketId))) {
    const e = evaluated[id];
    const own = source.entities[id];
    if (e?.kind !== 'blanket' || own?.kind !== 'blanket') continue;
    const next = overlayBlanket(e, own, source.timeline.tracks[id], entries, t);
    if (next !== e) set(id, next);
  }
  return out ?? evaluated;
}

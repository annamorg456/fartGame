// Auto key and unkeyed changes (SPEC §11.3, §25.2, B14). Runs inside every dispatch (store `afterApply`), on the same
// draft, so the keys written by an edit undo with it in one step. It compares the keyable values of every entity
// before and after the command:
// - Auto key on: a changed value is keyed at the playhead. The first key of a row written after 0 s also keys the
//   previous value at 0 s, so the change happens over time instead of everywhere.
// - Auto key off: a changed value on a row that has keys is reported as an unkeyed change (shown until scrubbing,
//   K keys it).
// Tracks of deleted entities are dropped. Pure (the caller owns the playhead and the editor marks).
// PERF8: with the store's `ApplyInfo` it compares only the entities the command touched, reads values from the
// command's plain result (no draft proxies, no JSON of drafts) and reconciles audio links only after timeline or
// entity-set changes. Without it (tests, the reference path) it scans every entity as before.
import type { Draft } from 'immer';
import { type AttachKeyValue, sameKeyTime, snapToFrame } from '../../../animation/timeline/model.ts';
import { TIMELINE_PARAMS } from '../../../animation/timeline/params.ts';
import { reconcileAudioLinks } from '../../../audio/clips.ts';
import { paramRow } from '../../../animation/timeline/rows.ts';
import type { ApplyInfo } from '../../touched.ts';
import type { Attachment, Entity, Id, SceneDoc, Transform } from '../../types.ts';
import { keyList, plain, tracksOf, upsertKey } from './keys.ts';

export interface AutoKeyContext {
  /** Playhead (scene seconds). */
  t: number;
  autoKey: boolean;
}

export interface UnkeyedChange {
  id: Id;
  row: string;
}

const sameVec = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => Math.abs(v - (b[i] ?? 0)) < 1e-9);
const sameTransform = (a: Transform, b: Transform): boolean =>
  sameVec(a.position, b.position) && sameVec(a.rotationDeg, b.rotationDeg) && sameVec(a.scale, b.scale);

/** What an attachment rests on (placement offsets excluded: those are param rows). */
function attachIdentity(a: Attachment | null): string {
  if (!a) return 'none';
  const { offset: _o, rotationDeg: _r, ...rest } = a;
  return JSON.stringify(rest);
}

/** Same attachment target (offsets excluded); identical objects skip the JSON. */
function sameAttachTarget(a: Attachment | null, b: Attachment | null): boolean {
  if (a === b) return true;
  return attachIdentity(a) === attachIdentity(b);
}

/** The ids to compare: the touched ones in document order (so new tracks keep the old insertion order), or all. */
function idsToCompare(before: SceneDoc, info: ApplyInfo | undefined): readonly Id[] {
  const touched = info?.touched;
  if (!touched) return Object.keys(before.entities);
  if (touched.size <= 1) return [...touched];
  return Object.keys(before.entities).filter((id) => touched.has(id));
}

export function attachValue(entity: Entity): AttachKeyValue | null {
  if (entity.kind !== 'character') return null;
  return { attachment: plain(entity.attachment), clipId: entity.pose.clipId, transform: plain(entity.transform) };
}

export function applyAutoKey(draft: Draft<SceneDoc>, before: SceneDoc, ctx: AutoKeyContext, info?: ApplyInfo): UnkeyedChange[] {
  // Reads go to the command's plain result when known (no proxies); writes always go through the draft.
  const read: SceneDoc = info?.after ?? (draft as SceneDoc);
  let pruned = false;
  if (!info || info.entitySet || info.timeline) {
    for (const id of Object.keys(read.timeline.tracks)) {
      if (!read.entities[id]) {
        delete draft.timeline.tracks[id];
        pruned = true;
      }
    }
  }
  // P3: audio clips of deleted events go with them.
  if (!info || info.timeline || pruned) reconcileAudioLinks(draft.timeline);
  const unkeyed: UnkeyedChange[] = [];
  const fps = read.timeline.fps;
  const t = snapToFrame(Math.min(Math.max(0, ctx.t), read.timeline.duration), fps);

  const handle = (id: Id, row: string, was: unknown, now: unknown): void => {
    const existing = draft.timeline.tracks[id];
    const keys = existing ? keyList(existing, row, false) : null;
    if (!ctx.autoKey) {
      if (keys?.length) unkeyed.push({ id, row });
      return;
    }
    const list = keyList(tracksOf(draft, id), row, true);
    if (!list) return;
    if (list.length === 0 && !sameKeyTime(t, 0, fps) && t > 0) upsertKey(list, 0, plain(was), fps);
    upsertKey(list, t, plain(now), fps);
  };

  for (const id of idsToCompare(before, info)) {
    const was = before.entities[id];
    const now = (info ? info.after.entities[id] : draft.entities[id]) as Entity | undefined;
    if (!was || !now || now.kind !== was.kind) continue;
    if (now === was) continue;
    const attachedNow = now.kind === 'character' && now.attachment !== null;
    const sameAttachment = now.kind === 'character' && was.kind === 'character'
      && sameAttachTarget(was.attachment, now.attachment);
    if (now.kind === 'character' && was.kind === 'character' && !sameAttachment) {
      handle(id, 'attach', attachValue(was), attachValue(now));
      continue;
    }
    if (!attachedNow && !sameTransform(was.transform, now.transform)) {
      handle(id, 'transform', was.transform, now.kind === 'camera' ? { ...plain(now.transform), scale: [1, 1, 1] } : now.transform);
    }
    for (const param of TIMELINE_PARAMS) {
      if (param.entity !== now.kind) continue;
      const a = param.get(was);
      const b = param.get(now);
      if (a === null || b === null || Math.abs(a - b) < 1e-9) continue;
      handle(id, paramRow(param.id), a, b);
    }
  }
  return unkeyed;
}

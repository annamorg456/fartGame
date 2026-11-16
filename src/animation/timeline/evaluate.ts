// The scene at time t (SPEC §26): the document with every keyed value replaced by its sample. Pure; entities without
// tracks are returned as they are (same object). `unkeyed` lists rows that show their document value instead of the
// keys (a temporary change made with Auto key off; SPEC §11.3): 'transform', 'attach' or 'param:<id>'. BL2: linked
// bed-action blocks then act as attachment and blanket step events (blanket/bedOverlay.ts); S3: stack join / leave
// events then take characters off their stack (stacking/events.ts). QR3: characters turn before walking a path that
// starts behind them (polish/turn.ts).
import { applyBedActions } from '../../blanket/bedOverlay.ts';
import { applyStackEvents } from '../../stacking/events.ts';
import type { Entity, Id, SceneDoc } from '../../document/types.ts';
import type { EntityTracks } from './model.ts';
import { timelineParam } from './params.ts';
import { paramRow } from './rows.ts';
import { sampleNumber, sampleStep, sampleTransform } from './sample.ts';
import { polishOf } from '../polish/settings.ts';
import { isYawOnly, turnFirstYaw, yawOfRotation } from '../polish/turn.ts';

export type UnkeyedMarks = Readonly<Record<Id, readonly string[]>>;

const clone = <T>(value: T): T => structuredClone(value);

/** Positions of cameras follow a Catmull-Rom through the keys (§25.5); other objects interpolate linearly. */
export function evaluateEntity(entity: Entity, tracks: EntityTracks | undefined, t: number, unkeyed: readonly string[] = []): Entity {
  if (!tracks) return entity;
  const shows = (row: string): boolean => !unkeyed.includes(row);
  let out: Entity | null = null;
  const edit = (): Entity => (out ??= clone(entity));

  if (entity.kind === 'character' && tracks.attachKeys?.length && shows('attach')) {
    const value = sampleStep(tracks.attachKeys, t);
    if (value) {
      const e = edit();
      if (e.kind === 'character') {
        e.attachment = value.attachment ? clone(value.attachment) : null;
        if (value.clipId.startsWith('clip.')) e.pose.clipId = value.clipId;
        if (!value.attachment) e.transform = shows('transform') ? clone(value.transform) : clone(entity.transform);
      }
    }
  }
  if (tracks.transformKeys?.length && shows('transform')) {
    const sampled = sampleTransform(tracks.transformKeys, t, entity.kind === 'camera' ? 'catmullRom' : 'linear');
    if (sampled) {
      const e = edit();
      e.transform = sampled;
      if (e.kind === 'camera') e.transform.scale = [1, 1, 1];
      // QR3: a character turns toward a path that starts behind it before walking it.
      if (e.kind === 'character' && polishOf(e).turnFirst) {
        const yaw = turnFirstYaw(tracks.transformKeys, t, yawOfRotation(sampled.rotationDeg));
        if (yaw !== null && isYawOnly(sampled.rotationDeg)) e.transform.rotationDeg = [0, Math.round(yaw * 1e4) / 1e4, 0];
      }
    }
  }
  if (tracks.params) {
    for (const [id, keys] of Object.entries(tracks.params)) {
      if (!keys.length) continue;
      const param = timelineParam(id);
      if (!param || param.get(out ?? entity) === null) continue;
      const value = shows(paramRow(id)) ? sampleNumber(keys, t, param.interp) : param.get(entity) ?? undefined;
      if (value !== undefined && value !== param.get(out ?? entity)) param.set(edit(), value);
    }
  }
  return out ?? entity;
}

/** The document at scene time `t` (the same object when nothing is keyed). */
export function evaluateDoc(doc: SceneDoc, t: number, unkeyed: UnkeyedMarks = {}): SceneDoc {
  let entities: SceneDoc['entities'] | null = null;
  for (const [id, tracks] of Object.entries(doc.timeline.tracks)) {
    const entity = doc.entities[id];
    if (!entity) continue;
    const evaluated = evaluateEntity(entity, tracks, t, unkeyed[id]);
    if (evaluated === entity) continue;
    entities ??= { ...doc.entities };
    entities[id] = evaluated;
  }
  const base = entities ?? doc.entities;
  const withBed = applyBedActions(doc, base, t);
  if (withBed !== base) entities = withBed as SceneDoc['entities'];
  // S3: characters off their stack at t (before a join, after a leave) stand at the event's spot.
  const current = entities ?? doc.entities;
  const withStack = applyStackEvents(doc, current, t);
  if (withStack !== current) entities = withStack as SceneDoc['entities'];
  return entities ? { ...doc, entities } : doc;
}

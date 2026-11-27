// Sitting down, lying down and getting up in free roam without a pop (S1's cut item: she played the sit-down clip in
// front of the seat and then snapped onto it). The engine's derived transitions (src/animation/polish/transitions.ts)
// do it right when an attach step key changes what a character does: after a key from free to a seat the sit-down
// clip plays with a root blend from the free spot onto the seat; before a key from a seat to free the stand-up clip
// plays and the root blends back to the free spot. So the game writes two attach keys at the playhead (free roam's
// looping timeline) and the entity's own fields hold the same final state, for when the keys are pruned.
import type { Draft } from 'immer';
import type { AttachKeyValue, Keyframe } from '../../animation/timeline/model.ts';
import type { CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';

/** The stand-up clip's length (s, clip.stand_up); a get-up from lying takes this plus 0.6 s. */
export const STAND_UP_SECONDS = 1.05;
export const GET_UP_SECONDS = 1.7;
/** How long the sit-down transition plays after its key (the clip and the 0.45 s root blend). */
export const SIT_DOWN_SECONDS = 1.3;
export const LIE_DOWN_SECONDS = 1.4;

type Attachment = NonNullable<CharacterEntity['attachment']>;

const r4 = (v: number): number => Math.round(v * 10000) / 10000;
/** A plain copy (the attachment may be an Immer draft, which structuredClone refuses). */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function freeValue(at: Vec3, yawDeg: number, clipId: string): AttachKeyValue {
  return { attachment: null, clipId, transform: { position: [r4(at[0]), 0, r4(at[2])], rotationDeg: [0, r4(yawDeg), 0], scale: [1, 1, 1] } };
}

function seatValue(seat: Attachment, clipId: string, at: Vec3, yawDeg: number): AttachKeyValue {
  return { attachment: plain(seat), clipId, transform: freeValue(at, yawDeg, clipId).transform };
}

function keysOf(d: Draft<SceneDoc>, id: string): Keyframe<AttachKeyValue>[] {
  const tracks = (d.timeline.tracks[id] ??= {});
  return (tracks.attachKeys ??= []) as Keyframe<AttachKeyValue>[];
}

/** Drops a character's attach keys (her entity fields take over). */
export function clearAttachKeys(d: Draft<SceneDoc>, id: string): void {
  const tracks = d.timeline.tracks[id];
  if (tracks?.attachKeys?.length) tracks.attachKeys = [];
}

/**
 * She sits (or lies) down on `seat` starting at scene time `t`: a key standing free at her spot, then the seat a
 * moment later; the entity is seated too (attachment, clip), so pruning the keys later changes nothing.
 */
export function sitDownKeys(d: Draft<SceneDoc>, id: string, t: number, stand: { at: Vec3; yaw: number }, seat: Attachment, clipId: string): void {
  const c = d.entities[id];
  if (c?.kind !== 'character') return;
  const keys = keysOf(d, id);
  keys.length = 0;
  keys.push({ t: r4(t), value: freeValue(stand.at, stand.yaw, 'clip.idle_breathing'), easing: 'linear' });
  keys.push({ t: r4(t + 0.05), value: seatValue(seat, clipId, stand.at, stand.yaw), easing: 'linear' });
  c.attachment = plain(seat);
  c.pose.clipId = clipId;
  c.transform.position = [r4(stand.at[0]), 0, r4(stand.at[2])];
  c.transform.rotationDeg = [0, r4(stand.yaw), 0];
}

/**
 * She gets up from her seat at scene time `t`: the seat key now and a free key when the stand-up clip has played
 * (`seconds` later), at her stand spot. The entity is left seated until `finishStandUp` (the keys drive her meanwhile).
 */
export function standUpKeys(d: Draft<SceneDoc>, id: string, t: number, stand: { at: Vec3; yaw: number }, seconds: number): void {
  const c = d.entities[id];
  if (c?.kind !== 'character' || !c.attachment) return;
  const keys = keysOf(d, id);
  keys.length = 0;
  keys.push({ t: r4(t), value: seatValue(c.attachment, c.pose.clipId, stand.at, stand.yaw), easing: 'linear' });
  keys.push({ t: r4(t + seconds), value: freeValue(stand.at, stand.yaw, 'clip.idle_breathing'), easing: 'linear' });
}

/** After the stand-up: no keys, the entity free at her stand spot. */
export function finishStandUp(d: Draft<SceneDoc>, id: string, stand: { at: Vec3; yaw: number }): void {
  const c = d.entities[id];
  if (c?.kind !== 'character') return;
  clearAttachKeys(d, id);
  c.attachment = null;
  c.transform.position = [r4(stand.at[0]), 0, r4(stand.at[2])];
  c.transform.rotationDeg = [0, r4(stand.yaw), 0];
}

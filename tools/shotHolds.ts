// Follow-up #62 (asked for in chat: "the films feel repetitive and unnatural ... same shots, same beat pattern"): what
// the camera itself does counts for the dead-time pass (tools/deadTime.ts), and no flash shots stay after it.
// (1) A camera move on air (a push-in, a pan, a zoom, a path) and a shot the builder marked as held on purpose are
// "something happening": a slow push-in on a profile close-up is no longer cut down to 2.5 s pieces. A held shot is
// marked on the camera track itself, in the cut's id (HOLD_PREFIX), so the mark survives in the template file without
// a new document field; it counts for at most MAX_HOLD seconds.
// (2) After the still stretches are taken out, a camera segment shorter than MIN_SHOT joins a neighbour (LongFilm.finish
// keeps cuts 0.75 s apart before the pass; the pass then left shots of 0.2 s). A cut that hides a jump (a seat change,
// a placement jump) keeps its time: the short segment joins the neighbour on its other side.
import type { CameraCut, KeyTransform, Keyframe } from '../src/animation/timeline/model.ts';
import type { SceneDoc } from '../src/document/types.ts';

export type Span = [number, number];

/** The shortest camera segment left after the dead-time pass (s). */
export const MIN_SHOT = 0.8;
/** A cut whose id starts with this is a shot the builder holds on purpose (see `holdShot`). */
export const HOLD_PREFIX = 'hold.';
/** How long a held shot counts as something happening (s); the rest of it is ordinary time. */
export const MAX_HOLD = 8;
/** The longest step between two camera keys that still reads as a move (s). */
const MOVE_SLOW = 12;
const MOVE_FAST = 0.2;
/** A boundary this close to a jump hides it (s). */
const JUMP_NEAR = 0.1;

export const isHeld = (cut: Pick<CameraCut, 'id'>): boolean => cut.id.startsWith(HOLD_PREFIX);

/**
 * Marks the shot on air at `at` as held on purpose (call it after the camera track is written, e.g. after
 * `LongFilm.finish`). Returns false when there is no shot at that time.
 */
export function holdShot(doc: SceneDoc, at: number): boolean {
  const cut = doc.timeline.cameraTrack.find((c) => at >= c.start - 1e-6 && at < c.end);
  if (!cut) return false;
  if (!isHeld(cut)) cut.id = `${HOLD_PREFIX}${cut.id}`;
  return true;
}

const changed = (a: KeyTransform, b: KeyTransform): boolean =>
  Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1], a.position[2] - b.position[2]) > 1e-4 ||
  a.rotationDeg.some((v, i) => Math.abs(v - b.rotationDeg[i]!) > 0.01);

function steps<T>(keys: readonly Keyframe<T>[] | undefined, differs: (a: T, b: T) => boolean): Span[] {
  const out: Span[] = [];
  (keys ?? []).forEach((k, i, all) => {
    const next = all[i + 1];
    if (next && next.t - k.t >= MOVE_FAST && next.t - k.t <= MOVE_SLOW && differs(k.value, next.value)) out.push([k.t, next.t]);
  });
  return out;
}

/** When each camera moves (transform, focal length and roll keys, a path), whether it is on air or not. */
export function cameraMoves(doc: SceneDoc): Map<string, Span[]> {
  const out = new Map<string, Span[]>();
  for (const e of Object.values(doc.entities)) {
    if (e.kind !== 'camera') continue;
    const tr = doc.timeline.tracks[e.id];
    const spans = steps(tr?.transformKeys, changed);
    for (const [param, keys] of Object.entries(tr?.params ?? {})) {
      if (param === 'camera.focal' || param === 'camera.roll') spans.push(...steps(keys, (a, b) => Math.abs(a - b) > 1e-3));
    }
    if (e.path?.enabled && e.path.points.length > 1) spans.push([e.path.start, e.path.start + e.path.duration]);
    if (spans.length) out.set(e.id, spans);
  }
  return out;
}

/** The camera's own activity: the moves of the camera on air, and the shots held on purpose (MAX_HOLD s each). */
export function cameraSpans(doc: SceneDoc): Span[] {
  const moves = cameraMoves(doc);
  const out: Span[] = [];
  for (const cut of doc.timeline.cameraTrack) {
    if (isHeld(cut)) out.push([cut.start, Math.min(cut.end, cut.start + MAX_HOLD)]);
    for (const [a, b] of moves.get(cut.cameraId) ?? []) {
      const span: Span = [Math.max(a, cut.start), Math.min(b, cut.end)];
      if (span[1] > span[0]) out.push(span);
    }
  }
  return out;
}

/** Whether a cut at `t` hides a jump: a seat change, a placement jump (two keys under GLIDE apart) or a prop appearing. */
function hidesJump(doc: SceneDoc, t: number): boolean {
  const near = (x: number): boolean => Math.abs(x - t) <= JUMP_NEAR;
  for (const [id, tr] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[id]?.kind === 'camera') continue;
    if ((tr.attachKeys ?? []).some((k) => k.t > 0 && near(k.t))) return true;
    const keys = tr.transformKeys ?? [];
    for (let i = 1; i < keys.length; i++) {
      if (near(keys[i]!.t) && keys[i]!.t - keys[i - 1]!.t < MOVE_FAST && changed(keys[i - 1]!.value, keys[i]!.value)) return true;
    }
    for (const [param, list] of Object.entries(tr.params ?? {})) {
      if (param.includes('visible') && list.some((k, i) => i > 0 && near(k.t) && k.value !== list[i - 1]!.value)) return true;
    }
  }
  return false;
}

/**
 * Joins every camera segment shorter than `min` to a neighbour; returns the times (start of each short segment) it
 * could not fix (both of its cuts hide a jump, or it is the only shot).
 */
export function mergeShortShots(doc: SceneDoc, min = MIN_SHOT): number[] {
  const track = doc.timeline.cameraTrack;
  const stuck = new Set<string>();
  const left: number[] = [];
  for (let guard = track.length * 2; guard > 0; guard--) {
    const i = track.findIndex((c) => c.end - c.start < min - 1e-6 && !stuck.has(c.id));
    if (i < 0) break;
    const [prev, cur, next] = [track[i - 1], track[i]!, track[i + 1]];
    const intoPrev = prev !== undefined && !hidesJump(doc, cur.start);
    const intoNext = next !== undefined && !hidesJump(doc, cur.end);
    if (!intoPrev && !intoNext) {
      stuck.add(cur.id);
      left.push(cur.start);
      continue;
    }
    // Both ways open: not the one that leaves the same camera on both sides of a lost cut, else the shorter neighbour.
    const sameAround = prev !== undefined && next !== undefined && prev.cameraId === next.cameraId;
    const toPrev = intoPrev && (!intoNext || (!sameAround && prev.end - prev.start <= next!.end - next!.start));
    if (toPrev) prev!.end = cur.end;
    else {
      next!.start = cur.start;
      next!.transitionIn = cur.transitionIn;
      next!.transitionDuration = cur.transitionDuration;
    }
    track.splice(i, 1);
    // Neighbours on the same camera are one shot.
    for (let j = track.length - 1; j > 0; j--) {
      if (track[j]!.cameraId !== track[j - 1]!.cameraId) continue;
      track[j - 1]!.end = track[j]!.end;
      if (isHeld(track[j]!) && !isHeld(track[j - 1]!)) track[j - 1]!.id = `${HOLD_PREFIX}${track[j - 1]!.id}`;
      track.splice(j, 1);
    }
  }
  return left;
}

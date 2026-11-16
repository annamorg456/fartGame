// Camera track (SPEC §26.1, C3): blocks per camera on the top timeline row, in scene seconds. The track is kept
// contiguous over [0, duration] once it has a block (the first starts at 0, each starts where the previous ends, the
// last ends at the duration), so a border between two blocks is one cut. A block's `transitionIn` plays across its
// start, centred on the cut: cut (none), crossfade (both cameras rendered and blended), whip (two fast pans meeting
// at the cut, with blur) or zoom (a fast focal punch-in across the cut). Pure: the viewport and the offline render
// both ask `shotAt(t)`.
import type { CameraCut } from '../animation/timeline/model.ts';

type Id = string;
type Transition = CameraCut['transitionIn'];

export const TRANSITIONS: readonly Transition[] = ['cut', 'crossfade', 'whip', 'zoom'];
export const TRANSITION_LABELS: Readonly<Record<Transition, string>> = {
  cut: 'Cut', crossfade: 'Crossfade', whip: 'Whip', zoom: 'Zoom',
};
/** Default length of each transition (seconds), used when the type is picked. */
export const TRANSITION_DEFAULTS: Readonly<Record<Transition, number>> = { cut: 0, crossfade: 0.5, whip: 0.3, zoom: 0.25 };
export const TRANSITION_RANGE = [0.05, 2] as const;
/** Shortest block (seconds). */
export const MIN_SHOT = 0.1;

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/**
 * The clean track: sorted by start, contiguous over [0, duration], blocks shorter than MIN_SHOT merged into their
 * neighbour, neighbours on the same camera merged, transition lengths clamped (the first block has none).
 */
export function normalizeTrack(track: readonly CameraCut[], duration: number): CameraCut[] {
  const sorted = [...track].filter((c) => c.start < duration - 1e-6).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const out: CameraCut[] = [];
  for (const c of sorted) {
    const prev = out[out.length - 1];
    if (prev && c.start - prev.start < MIN_SHOT) {
      // The earlier block is too short to keep: the later one takes its place (and its transition).
      out[out.length - 1] = { ...c, start: prev.start, transitionIn: prev.transitionIn, transitionDuration: prev.transitionDuration };
      continue;
    }
    out.push({ ...c });
  }
  for (let i = 0; i < out.length; i++) {
    const c = out[i]!;
    c.start = i === 0 ? 0 : round6(c.start);
    c.end = i === out.length - 1 ? duration : round6(out[i + 1]!.start);
    if (i === 0 || c.transitionIn === 'cut') {
      if (i === 0) c.transitionIn = 'cut';
      c.transitionDuration = 0;
    } else c.transitionDuration = round6(clamp(c.transitionDuration, TRANSITION_RANGE[0], TRANSITION_RANGE[1]));
  }
  // Neighbours on the same camera are one shot: the earlier block absorbs the later one.
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i]!.cameraId === out[i - 1]!.cameraId) {
      out[i - 1]!.end = out[i]!.end;
      out.splice(i, 1);
    }
  }
  return out;
}

/** Index of the block under scene time t (−1 for an empty track). */
export function cutIndexAt(track: readonly CameraCut[], t: number): number {
  for (let i = track.length - 1; i >= 0; i--) if (t >= track[i]!.start - 1e-9) return i;
  return track.length ? 0 : -1;
}

/**
 * "Cut here": splits the block under t and gives the part after t to `cameraId` (an empty track becomes the
 * fallback camera up to t, then `cameraId`). At a block's start it just switches that block's camera.
 */
export function cutHere(track: readonly CameraCut[], t: number, cameraId: Id, duration: number, newId: () => Id, fallback: Id | null): CameraCut[] {
  const at = clamp(t, 0, duration);
  if (track.length === 0) {
    const blocks: CameraCut[] = [];
    if (fallback && fallback !== cameraId && at >= MIN_SHOT) blocks.push(block(newId(), fallback, 0, at));
    blocks.push(block(newId(), cameraId, blocks.length ? at : 0, duration));
    return normalizeTrack(blocks, duration);
  }
  const i = cutIndexAt(track, at);
  const cur = track[i]!;
  if (at - cur.start < MIN_SHOT) return normalizeTrack(track.map((c, j) => (j === i ? { ...c, cameraId } : c)), duration);
  const next = [...track.slice(0, i), { ...cur, end: at }, block(newId(), cameraId, at, cur.end), ...track.slice(i + 1)];
  return normalizeTrack(next, duration);
}

function block(id: Id, cameraId: Id, start: number, end: number): CameraCut {
  return { id, cameraId, start, end, transitionIn: 'cut', transitionDuration: 0 };
}

/** Moves the border at the start of block `index` (index ≥ 1) to t, keeping both neighbours at least MIN_SHOT long. */
export function moveBorder(track: readonly CameraCut[], index: number, t: number, duration: number): CameraCut[] {
  const cur = track[index];
  const prev = track[index - 1];
  if (!cur || !prev) return [...track];
  const at = round6(clamp(t, prev.start + MIN_SHOT, cur.end - MIN_SHOT));
  return normalizeTrack(track.map((c, j) => (j === index ? { ...c, start: at } : j === index - 1 ? { ...c, end: at } : c)), duration);
}

/** Removes a block: the previous one grows over it (or the next one when it is the first). */
export function removeBlock(track: readonly CameraCut[], id: Id, duration: number): CameraCut[] {
  const i = track.findIndex((c) => c.id === id);
  if (i < 0) return [...track];
  const next = track.filter((c) => c.id !== id);
  if (i === 0 && next[0]) next[0] = { ...next[0], start: 0 };
  return normalizeTrack(next, duration);
}

export interface TransitionState {
  type: Exclude<Transition, 'cut'>;
  /** The camera of the shot before the cut and after it. */
  fromId: Id;
  toId: Id;
  /** 0 at the window start, 0.5 at the cut, 1 at the window end. */
  progress: number;
}

export interface Shot {
  /** The camera the cut says at t (null for an empty track: the active camera). */
  cameraId: Id | null;
  index: number;
  transition: TransitionState | null;
}

/** The shot at scene time t: which camera, and the transition in progress around the nearest cut. */
export function shotAt(track: readonly CameraCut[], t: number): Shot {
  const index = cutIndexAt(track, t);
  if (index < 0) return { cameraId: null, index, transition: null };
  const cur = track[index]!;
  const shot: Shot = { cameraId: cur.cameraId, index, transition: null };
  // The window of this block's own transition (t just after its start) or of the next block (t just before it).
  const windowOf = (i: number): TransitionState | null => {
    const c = track[i];
    const p = track[i - 1];
    if (!c || !p || c.transitionIn === 'cut' || c.transitionDuration <= 0) return null;
    const half = Math.min(c.transitionDuration / 2, (c.end - c.start) / 2, (p.end - p.start) / 2);
    if (t < c.start - half || t > c.start + half || half <= 0) return null;
    return { type: c.transitionIn, fromId: p.cameraId, toId: c.cameraId, progress: (t - (c.start - half)) / (2 * half) };
  };
  shot.transition = windowOf(index) ?? windowOf(index + 1);
  return shot;
}

const smooth = (p: number): number => p * p * (3 - 2 * p);

/** Crossfade: weight of the camera that is not the shot's own (the other one), 0 at the window ends, 0.5 at the cut. */
export function crossfadeOther(progress: number): number {
  const p = clamp(progress, 0, 1);
  return p < 0.5 ? smooth(p) : 1 - smooth(p);
}

/** Whip: yaw offset (degrees, turning toward the next shot) of the shown camera, and the blur strength 0–1. */
export const WHIP = { angleDeg: 70 } as const;
export function whipAt(progress: number): { yawDeg: number; blur: number } {
  const p = clamp(progress, 0, 1);
  if (p < 0.5) {
    const u = p / 0.5; // outgoing: ease in, faster and faster
    return { yawDeg: -WHIP.angleDeg * u * u * u, blur: u * u };
  }
  const u = (1 - p) / 0.5; // incoming: arrives from the other side, slowing down
  return { yawDeg: WHIP.angleDeg * u * u * u, blur: u * u };
}

/** Zoom: focal multiplier of the shown camera (the outgoing one punches in, the incoming one settles from a tight frame). */
export const ZOOM_PUNCH = { out: 2.4, in: 1.6 } as const;
export function zoomPunchAt(progress: number): number {
  const p = clamp(progress, 0, 1);
  if (p < 0.5) {
    const u = p / 0.5;
    return 1 + (ZOOM_PUNCH.out - 1) * u * u * u;
  }
  const u = (1 - p) / 0.5;
  return 1 + (ZOOM_PUNCH.in - 1) * u * u;
}

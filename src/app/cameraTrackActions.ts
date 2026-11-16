// Camera track and time remap actions (SPEC §26.1, §26.2; C3): "Cut here" at the playhead, select / remove a shot,
// add a slow-mo range or a freeze frame at the playhead, the "pitch follows slow-mo" switch. Each is one command.
import { normalizeTrack } from '../cameras/cuts.ts';
import { DEFAULT_FREEZE, DEFAULT_SLOWMO } from '../cameras/timeRemap.ts';
import { createId } from '../document/factory.ts';
import { cutCameraHere, removeCameraCut } from '../document/commands/timeline/cameraTrack.ts';
import { addRemapRange, removeRemapRanges, setPitchFollowsSlowmo } from '../document/commands/timeline/remap.ts';
import { docs } from '../document/store.ts';
import type { Id } from '../document/types.ts';
import { cameraIds, sceneCameraAt } from './cameraActions.ts';
import { editor } from './editorStore.ts';
import { playback } from './playback.ts';

const doc = () => docs.store.getState().doc;

/** "Cut here": from the playhead on, the track shows `cameraId` (an empty track starts with the current scene camera). */
export function cutHere(cameraId: Id): void {
  const d = doc();
  if (d.entities[cameraId]?.kind !== 'camera') return;
  const t = playback.get().time;
  const fallback = sceneCameraAt(d, t) ?? cameraIds()[0] ?? null;
  docs.dispatch(cutCameraHere, { t, cameraId, ids: [createId(), createId()], fallback });
  const track = docs.store.getState().doc.timeline.cameraTrack;
  const index = track.findIndex((c, i) => t >= c.start - 1e-6 && (i === track.length - 1 || t < track[i + 1]!.start - 1e-6));
  playback.set({ selectedCut: track[index]?.id ?? null, selectedRemap: null, selectedKeys: [], selectedBlocks: [], selectedEvents: [], selectedAudio: [] });
}

export function selectCut(id: Id | null): void {
  playback.set({ selectedCut: id, selectedRemap: null, selectedKeys: [], selectedBlocks: [], selectedEvents: [], selectedAudio: [] });
}

export function selectRemap(id: Id | null): void {
  playback.set({ selectedRemap: id, selectedCut: null, selectedKeys: [], selectedBlocks: [], selectedEvents: [], selectedAudio: [] });
}

export function removeCut(id: Id): void {
  docs.dispatch(removeCameraCut, { id });
  if (playback.get().selectedCut === id) playback.set({ selectedCut: null });
}

/** Adds a slow-mo range from the playhead (1 s of scene at 0.5×, inside the duration). */
export function addSlowmo(): void {
  const { time } = playback.get();
  const { duration, timeRemap } = doc().timeline;
  let start = Math.min(time, duration - 0.2);
  const inside = timeRemap.find((r) => r.type === 'slowmo' && start >= r.start - 1e-6 && start < r.end);
  if (inside?.type === 'slowmo') start = inside.end;
  const end = Math.min(duration, start + DEFAULT_SLOWMO.length);
  if (end - start < 0.1) {
    editor.toast('No room for a slow-mo range here');
    return;
  }
  const id = createId();
  docs.dispatch(addRemapRange, { range: { id, type: 'slowmo', start, end, speed: DEFAULT_SLOWMO.speed } });
  selectRemap(id);
}

/** Adds a freeze frame at the playhead (1.5 s hold). */
export function addFreeze(crashZoom = false): void {
  const { time } = playback.get();
  if (doc().timeline.timeRemap.some((r) => r.type === 'freeze' && Math.abs(r.at - time) < 1e-6)) {
    editor.toast('There is already a freeze frame here');
    return;
  }
  const id = createId();
  docs.dispatch(addRemapRange, { range: { id, type: 'freeze', at: time, hold: DEFAULT_FREEZE.hold, ...(crashZoom ? { crashZoom } : {}) } });
  selectRemap(id);
}

export function removeRemap(id: Id): void {
  docs.dispatch(removeRemapRanges, { ids: [id] });
  if (playback.get().selectedRemap === id) playback.set({ selectedRemap: null });
}

export function togglePitchFollowsSlowmo(): void {
  docs.dispatch(setPitchFollowsSlowmo, { on: doc().timeline.pitchFollowsSlowmo === false });
}

/** Delete on the timeline: removes the selected shot or remap range. Returns false when neither is selected. */
export function deleteCutOrRemap(): boolean {
  const { selectedCut, selectedRemap } = playback.get();
  if (selectedCut) removeCut(selectedCut);
  else if (selectedRemap) removeRemap(selectedRemap);
  else return false;
  return true;
}

/** Index of the shot block whose start border is within `tolerance` seconds of t (index ≥ 1), or −1. */
export function borderNear(t: number, tolerance: number): number {
  const track = normalizeTrack(doc().timeline.cameraTrack, doc().timeline.duration);
  let best = -1;
  let bestD = tolerance;
  for (let i = 1; i < track.length; i++) {
    const d = Math.abs(track[i]!.start - t);
    if (d <= bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

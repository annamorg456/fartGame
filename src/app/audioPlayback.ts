// Live audio playback synced to the timeline (SPEC §24, §26.2, P3). While the playhead plays, every Audio row clip
// is scheduled on the LiveMixer from the current scene time. Pausing stops the sound; a jump of the playhead (seek,
// loop wrap, or drift between the frame clock and the audio clock over 0.15 s) and any change to the clips reschedule
// it. Imported files still decoding join with a reschedule when they are ready.
// C3: the live mix follows the output clock (τ) with the time remap applied (scene clips pitched by slow-mo when
// "pitch follows slow-mo" is on); a remap edit reschedules.
// QR10 (§43.10): placed sounds (events, voices, foley) ring in the room and muffle in boxes and under blankets
// (`clipSpaces` without a listener: the camera placement is for renders).
// §49.1: the whole remaining timeline is planned (pure, cheap) but only the items starting in the next 30 s are
// scheduled (their buffers rendered); the window is topped up as the playhead advances, without stopping what plays,
// so the first Play of a long film does not freeze the editor. Exports are unaffected (they mix the whole range).
import { firstHorizon, refillHorizon, windowEnd } from '../audio/liveWindow.ts';
import { type BufferFor, planPlayback, type PlayItem } from '../audio/mixer.ts';
import { timeMapOf } from '../cameras/timeRemap.ts';
import { docs } from '../document/store.ts';
import { mixer, soundBuffers, useSoundSettings } from './audioActions.ts';
import { outputLength, playback, usePlayback } from './playback.ts';
import { mixClips } from './prankActions.ts';
import { voiceKey } from '../audio/voiceClips.ts';
import { clipSpaces, roomReverbs } from './acousticsState.ts';

/** How far the playhead may wander from the audio clock before the sound is rescheduled (seconds). */
const MAX_DRIFT = 0.15;

let anchor: { ctxTime: number; outTime: number } | null = null;
let derivedKey = '';
/** §49.1: the playing plan (items sorted by start), the first unscheduled item and the scheduled horizon (s after `from`). */
let plan: { items: PlayItem[]; next: number; horizon: number; total: number; bufferFor: BufferFor } | null = null;

/** Identity of the derived (transient) clips: a change reschedules the live mix. */
function clipsKey(doc: Parameters<typeof mixClips>[0]): string {
  return mixClips(doc).filter((c) => c.id.startsWith('derived:')).map((c) => `${c.id}@${c.start}:${c.soundId ?? ''}:${c.source.type === 'synth' ? c.source.preset : ''}`).join('|');
}

function schedule(from: number): void {
  const { doc } = docs.store.getState();
  const { muted } = useSoundSettings.getState();
  // P4: derived cushion triggers bring transient sounds (never stored on the Audio row).
  const clips = mixClips(doc);
  derivedKey = clipsKey(doc);
  plan = null;
  if (muted || clips.length === 0) {
    mixer.stop();
    anchor = { ctxTime: mixer.currentTime, outTime: from };
    return;
  }
  const tl = doc.timeline;
  const until = outputLength(tl);
  const items = planPlayback(clips, doc.imports, from, until, { map: timeMapOf(tl), pitch: tl.pitchFollowsSlowmo !== false },
    clipSpaces(doc, clips));
  const byId = new Map(clips.map((c) => [c.id, c]));
  const onReady = (): void => {
    if (playback.get().playing) schedule(playback.get().outTime);
  };
  const bufferFor: BufferFor = (clipId) => {
    const clip = byId.get(clipId);
    return clip ? soundBuffers.get(clip.source, doc.imports, onReady) : null;
  };
  const total = Math.max(0, until - from);
  const horizon = firstHorizon(total);
  const end = windowEnd(items, 0, horizon >= total ? Number.POSITIVE_INFINITY : horizon);
  const ctxTime = mixer.play(items.slice(0, end), bufferFor, undefined, roomReverbs);
  anchor = ctxTime === null ? null : { ctxTime, outTime: from };
  if (ctxTime !== null) plan = { items, next: end, horizon, total, bufferFor };
}

/** §49.1: schedules the next items once less than LIVE_REFILL_S is scheduled ahead of the audio clock. */
function topUp(): void {
  if (!plan || !anchor) return;
  const horizon = refillHorizon(plan.horizon, mixer.currentTime - anchor.ctxTime, plan.total);
  if (horizon === null) return;
  const end = windowEnd(plan.items, plan.next, horizon >= plan.total ? Number.POSITIVE_INFINITY : horizon);
  if (end > plan.next) mixer.append(plan.items.slice(plan.next, end), plan.bufferFor);
  plan.next = end;
  plan.horizon = horizon;
}

function stop(): void {
  mixer.stop();
  anchor = null;
  plan = null;
}

/** Starts following the playhead. Call once at startup. */
export function installAudioPlayback(): void {
  usePlayback.subscribe((s, prev) => {
    // Selecting keys, blocks or markers clears the Audio row selection (one timeline selection at a time).
    if (s.selectedAudio.length && (s.selectedKeys !== prev.selectedKeys || s.selectedBlocks !== prev.selectedBlocks || s.selectedEvents !== prev.selectedEvents)
      && (s.selectedKeys.length || s.selectedBlocks.length || s.selectedEvents.length)) {
      playback.set({ selectedAudio: [] });
    }
    if (!s.playing) {
      if (prev.playing) stop();
      return;
    }
    if (!prev.playing || !anchor) {
      schedule(s.outTime);
      return;
    }
    if (s.outTime === prev.outTime) return;
    const expected = anchor.outTime + (mixer.currentTime - anchor.ctxTime);
    if (Math.abs(s.outTime - expected) > MAX_DRIFT) schedule(s.outTime);
    else topUp();
  });
  docs.store.subscribe((state, prev) => {
    if (!playback.get().playing) return;
    const a = state.doc.timeline;
    const b = prev.doc.timeline;
    if (a.audio !== b.audio || state.doc.imports !== prev.doc.imports || a.duration !== b.duration || a.timeRemap !== b.timeRemap
      || a.pitchFollowsSlowmo !== b.pitchFollowsSlowmo || clipsKey(state.doc) !== derivedKey
      || state.doc.foley !== prev.doc.foley || state.doc.room !== prev.doc.room
      || (a.tracks !== b.tracks && voiceKey(state.doc) !== voiceKey(prev.doc))) schedule(playback.get().outTime);
  });
  useSoundSettings.subscribe((s, prev) => {
    if (s.muted !== prev.muted && playback.get().playing) schedule(playback.get().outTime);
  });
}

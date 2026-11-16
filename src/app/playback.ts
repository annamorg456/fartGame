// Playback and timeline editor state (SPEC §4.1, §11.3, §26; B14): the playhead, play/pause, Auto key, the unkeyed
// changes (rows of entities showing a temporary document value), the timeline selection and the expanded entity
// groups. Not saved, not undoable. The viewport's PlaybackDriver advances the playhead while playing.
// C3 (§26.2): the playhead has two clocks. `outTime` is output time τ (the ruler, Play, the audio); `time` is scene
// time t = R(τ), which every sampler reads. Seeking by scene time puts τ at the first output moment showing it.
import { create } from 'zustand';
import { playRange, type TimelineDoc } from '../animation/timeline/model.ts';
import { outputAt, outputDuration, rateAt, sceneAt, timeMapOf } from '../cameras/timeRemap.ts';
import type { BlockRef } from '../document/commands/timeline/blocks.ts';
import type { EventRef } from '../document/commands/timeline/events.ts';
import type { KeyRef } from '../document/commands/timeline/keys.ts';
import { docs } from '../document/store.ts';
import type { Id } from '../document/types.ts';

export interface PlaybackState {
  /** Playhead in scene seconds (t = R(τ)). */
  time: number;
  /** C3: playhead in output seconds (τ: the ruler and the video). */
  outTime: number;
  /** C3: the selected camera-track block or time-remap range (one at a time). */
  selectedCut: Id | null;
  selectedRemap: Id | null;
  playing: boolean;
  /** Off by default (SPEC §11.3). */
  autoKey: boolean;
  /** Rows per entity showing their document value instead of the keys ('transform', 'attach', 'param:<id>'). */
  unkeyed: Record<Id, string[]>;
  selectedKeys: KeyRef[];
  selectedBlocks: BlockRef[];
  /** P2: selected markers on Events rows. */
  selectedEvents: EventRef[];
  /** P3: selected clips on the Audio row. */
  selectedAudio: Id[];
  /** Entity groups showing their sub-rows (collapsed into one summary lane by default, §26.1). */
  expanded: Id[];
  /** Timeline zoom: pixels per second. */
  pxPerSec: number;
}

export const usePlayback = create<PlaybackState>()(() => ({
  time: 0,
  outTime: 0,
  selectedCut: null,
  selectedRemap: null,
  playing: false,
  autoKey: false,
  unkeyed: {},
  selectedKeys: [],
  selectedBlocks: [],
  selectedEvents: [],
  selectedAudio: [],
  expanded: [],
  pxPerSec: 80,
}));

// C3: one timeline selection at a time: picking keys, blocks, markers or sounds drops the selected shot / remap range.
usePlayback.subscribe((s, prev) => {
  if (!s.selectedCut && !s.selectedRemap) return;
  const picked = (a: readonly unknown[], b: readonly unknown[]): boolean => a !== b && a.length > 0;
  if (picked(s.selectedKeys, prev.selectedKeys) || picked(s.selectedBlocks, prev.selectedBlocks)
    || picked(s.selectedEvents, prev.selectedEvents) || picked(s.selectedAudio, prev.selectedAudio)) {
    usePlayback.setState({ selectedCut: null, selectedRemap: null });
  }
});

const timeline = () => docs.store.getState().doc.timeline;

/** The output-time play range: in/out (or the whole scene) through the remap; a freeze at the end counts. */
export function outputRange(tl: TimelineDoc): [number, number] {
  const [a, b] = playRange(tl);
  const map = timeMapOf(tl);
  return [outputAt(map, a, 'first'), outputAt(map, b, 'last')];
}

/** Output length of the timeline (the video length). */
export const outputLength = (tl: TimelineDoc): number => outputDuration(timeMapOf(tl), tl.duration);

function setOutput(tau: number, extra: Partial<PlaybackState> = {}): void {
  const tl = timeline();
  const out = Math.min(Math.max(0, Number.isFinite(tau) ? tau : 0), outputLength(tl));
  const time = Math.min(sceneAt(timeMapOf(tl), out), tl.duration);
  const { unkeyed } = usePlayback.getState();
  usePlayback.setState(Object.keys(unkeyed).length ? { ...extra, time, outTime: out, unkeyed: {} } : { ...extra, time, outTime: out });
}

export const playback = {
  get: usePlayback.getState,
  set: usePlayback.setState,
  /** Moves the playhead to scene time t (clamped to the duration); scrubbing discards unkeyed changes (SPEC §11.3). */
  seek(t: number): void {
    const tl = timeline();
    const time = Math.min(Math.max(0, Number.isFinite(t) ? t : 0), tl.duration);
    const outTime = outputAt(timeMapOf(tl), time, 'first');
    const { unkeyed } = usePlayback.getState();
    usePlayback.setState(Object.keys(unkeyed).length ? { time, outTime, unkeyed: {} } : { time, outTime });
  },
  /** C3: moves the playhead to output time τ (the ruler). */
  seekOutput(tau: number): void {
    setOutput(tau);
  },
  /** Keeps the scene time and re-derives τ (after the remap changed). */
  resync(): void {
    const tl = timeline();
    const { time, outTime } = usePlayback.getState();
    const map = timeMapOf(tl);
    if (Math.abs(sceneAt(map, outTime) - time) < 1e-6) return;
    usePlayback.setState({ outTime: outputAt(map, Math.min(time, tl.duration), 'first') });
  },
  /** Scene seconds per output second at the playhead while playing (1 when paused): idle motion scales with it. */
  sceneRate(): number {
    const s = usePlayback.getState();
    return s.playing ? rateAt(timeMapOf(timeline()), s.outTime) : 1;
  },
  play(): void {
    const [a, b] = outputRange(timeline());
    const { outTime } = usePlayback.getState();
    // Pressing play at (or past) the end starts over.
    if (outTime >= b - 1e-3 || outTime < a - 1e-6) setOutput(a);
    else setOutput(outTime);
    usePlayback.setState({ playing: true });
  },
  pause(): void {
    usePlayback.setState({ playing: false });
  },
  toggle(): void {
    if (usePlayback.getState().playing) playback.pause();
    else playback.play();
  },
  jumpStart(): void {
    setOutput(outputRange(timeline())[0]);
  },
  jumpEnd(): void {
    playback.pause();
    setOutput(outputRange(timeline())[1]);
  },
  /** One output frame back or forward at the output fps. */
  step(frames: number): void {
    const fps = timeline().fps;
    playback.pause();
    setOutput(Math.round(usePlayback.getState().outTime * fps + frames) / fps);
  },
  /**
   * Advances the playhead by `dt` while playing: wraps inside the play range with loop on, stops at its end with loop
   * off. Called once per frame by the viewport.
   */
  advance(dt: number): void {
    const s = usePlayback.getState();
    if (!s.playing || dt <= 0) return;
    const tl = timeline();
    const [a, b] = outputRange(tl);
    let tau = s.outTime + dt;
    if (tau >= b) {
      if (tl.loop && b - a > 1e-3) tau = a + ((tau - a) % (b - a));
      else {
        const map = timeMapOf(tl);
        usePlayback.setState({ outTime: b, time: Math.min(sceneAt(map, b), tl.duration), playing: false });
        return;
      }
    }
    usePlayback.setState({ outTime: tau, time: Math.min(sceneAt(timeMapOf(tl), tau), tl.duration) });
  },
  toggleAutoKey(): void {
    usePlayback.setState((s) => ({ autoKey: !s.autoKey }));
  },
  markUnkeyed(changes: ReadonlyArray<{ id: Id; row: string }>): void {
    const next = { ...usePlayback.getState().unkeyed };
    let changed = false;
    for (const { id, row } of changes) {
      const rows = next[id] ?? [];
      if (rows.includes(row)) continue;
      next[id] = [...rows, row];
      changed = true;
    }
    if (changed) usePlayback.setState({ unkeyed: next });
  },
  clearUnkeyed(id?: Id): void {
    const { unkeyed } = usePlayback.getState();
    if (id === undefined) {
      if (Object.keys(unkeyed).length) usePlayback.setState({ unkeyed: {} });
      return;
    }
    if (!unkeyed[id]) return;
    const next = { ...unkeyed };
    delete next[id];
    usePlayback.setState({ unkeyed: next });
  },
  toggleExpanded(id: Id): void {
    const { expanded } = usePlayback.getState();
    usePlayback.setState({ expanded: expanded.includes(id) ? expanded.filter((e) => e !== id) : [...expanded, id] });
  },
  clearSelection(): void {
    const s = usePlayback.getState();
    if (s.selectedKeys.length || s.selectedBlocks.length || s.selectedEvents.length || s.selectedAudio.length || s.selectedCut || s.selectedRemap) {
      usePlayback.setState({ selectedKeys: [], selectedBlocks: [], selectedEvents: [], selectedAudio: [], selectedCut: null, selectedRemap: null });
    }
  },
};

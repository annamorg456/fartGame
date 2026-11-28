// Mixing the Audio row (SPEC §24, §27, P3). `planPlayback` is the pure part: from a time on, which clips play, when,
// from where in the source, for how long and with which gain points (volume × fades). `LiveMixer` schedules that plan
// on a Web Audio context for live playback in sync with the timeline; `renderMixdown` schedules the same plan on an
// OfflineAudioContext for the export (deterministic).
// C3 (§26.2): with a time remap the plan is in output time. Output clips (music) ignore it; scene clips start at the
// output moment of their start and, with "pitch follows slow-mo", play at the remapped rate (playbackRate steps:
// pitched down in slow-mo, held silent in a freeze); without it they play at normal speed from their mapped start.
// QR10 (§43.10): an item may carry a space (room acoustics): direct gain and pan, a muffling low-pass and a send to
// the room's reverb (a ConvolverNode per room, from `Reverbs`); items without one play exactly as before.
// §49.1: live playback schedules a window ahead and tops it up with `LiveMixer.append` (same context time origin,
// nothing stops); ended sources drop out. The export mixdown is unchanged: it schedules the whole range at once.
import type { AudioClip } from '../animation/timeline/model.ts';
import { isNeutralSpace, type ItemSpace } from './acoustics.ts';
import { outputAt, outputPieces, sceneAt, type TimeMap } from '../cameras/timeRemap.ts';
import type { ImportedFile } from '../document/types.ts';
import { clipGainAt, clipLength } from './clips.ts';
import { SAMPLE_RATE } from './dsp.ts';

type Imports = Readonly<Record<string, ImportedFile>> | undefined;

export interface PlayItem {
  clipId: string;
  /** Seconds after `from` when the clip starts sounding (0 when it is already playing at `from`). */
  when: number;
  /** Seconds into the source where playback starts. */
  offset: number;
  /** Seconds it plays. */
  duration: number;
  /** Gain points [seconds after the item's start, gain], at least one; linear between them. */
  gains: Array<[number, number]>;
  /** C3: playbackRate steps [seconds after the item's start, rate] (pitch follows slow-mo). */
  rates?: Array<[number, number]>;
  /** C3: output seconds the item sounds (with `rates`; `duration` is then source seconds). */
  span?: number;
  /** QR10: how it sounds in the room (absent = dry, centred, full level). */
  space?: ItemSpace;
}

/** QR10: the rooms' impulse responses (stereo, at the context's rate), by the room key of an item's space. */
export interface Reverbs {
  ir(room: string, sampleRate: number): [Float32Array, Float32Array] | null;
}

/** One ConvolverNode per room on a context, made on first use. */
class RoomBus {
  private nodes = new Map<string, ConvolverNode | null>();

  constructor(private readonly ctx: BaseAudioContext, private readonly destination: AudioNode, private readonly reverbs: Reverbs | undefined) {}

  input(room: string): AudioNode | null {
    if (!this.reverbs) return null;
    let node = this.nodes.get(room);
    if (node === undefined) {
      node = null;
      const ir = this.reverbs.ir(room, this.ctx.sampleRate);
      if (ir && ir[0].length > 0) {
        const buffer = this.ctx.createBuffer(2, ir[0].length, this.ctx.sampleRate);
        buffer.copyToChannel(ir[0] as Float32Array<ArrayBuffer>, 0);
        buffer.copyToChannel(ir[1] as Float32Array<ArrayBuffer>, 1);
        node = this.ctx.createConvolver();
        node.normalize = false;
        node.buffer = buffer;
        node.connect(this.destination);
      }
      this.nodes.set(room, node);
    }
    return node;
  }

  disconnect(): void {
    for (const n of this.nodes.values()) n?.disconnect();
    this.nodes.clear();
  }
}

/** C3: the time remap applied to the plan (absent = scene time is output time). */
export interface PlanRemap {
  map: TimeMap;
  /** Scene clips play at the remapped rate. */
  pitch: boolean;
}

/** One clip placed at `start` (output seconds) at normal speed. */
function planPlain(clip: AudioClip, start: number, length: number, from: number, until: number): PlayItem | null {
  const end = Math.min(start + length, until);
  if (end <= from + 1e-6 || start >= until) return null;
  const local0 = Math.max(0, from - start);
  const duration = end - Math.max(start, from);
  if (duration <= 1e-4) return null;
  const marks = new Set([local0, clip.fadeIn, length - clip.fadeOut, local0 + duration]);
  const gains = [...marks]
    .filter((l) => l >= local0 - 1e-9 && l <= local0 + duration + 1e-9)
    .sort((a, b) => a - b)
    .map((l): [number, number] => [l - local0, clipGainAt(clip, Math.min(Math.max(l, 0), length), length)]);
  return { clipId: clip.id, when: Math.max(0, start - from), offset: clip.trimIn + local0, duration, gains };
}

/** C3: a scene clip following the remap rate between output `from` and `until`. */
function planRemapped(clip: AudioClip, length: number, map: TimeMap, from: number, until: number): PlayItem | null {
  const pieces = outputPieces(map, clip.start, clip.start + length)
    .map((p) => ({ ...p, a: Math.max(p.t0, from), b: Math.min(p.t1, until) }))
    .filter((p) => p.b - p.a > 1e-6);
  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  if (!first || !last) return null;
  const local = (tau: number): number => sceneAt(map, tau) - clip.start;
  const l0 = Math.max(0, local(first.a));
  const sourceLen = Math.max(0, local(last.b) - l0);
  if (sourceLen <= 1e-4) return null;
  const t0 = first.a;
  const gains: Array<[number, number]> = [];
  const rates: Array<[number, number]> = [];
  const gain = (l: number): number => clipGainAt(clip, Math.min(Math.max(l, 0), length), length);
  for (const p of pieces) {
    const d0 = p.a - t0;
    const d1 = p.b - t0;
    rates.push([d0, p.rate]);
    if (p.rate === 0) {
      // A freeze holds the sound still: silent through the hold (5 ms ramps).
      gains.push([Math.min(d1, d0 + 0.005), 0], [Math.max(d0, d1 - 0.005), 0]);
      continue;
    }
    const la = local(p.a);
    const lb = local(p.b);
    gains.push([d0, gain(la)]);
    for (const m of [clip.fadeIn, length - clip.fadeOut]) {
      if (m > la + 1e-9 && m < lb - 1e-9) gains.push([d0 + (m - la) / p.rate, gain(m)]);
    }
    gains.push([d1, gain(lb)]);
  }
  gains.sort((a, b) => a[0] - b[0]);
  return {
    clipId: clip.id, when: Math.max(0, t0 - from), offset: clip.trimIn + l0, duration: sourceLen, gains, rates, span: last.b - t0,
  };
}

/**
 * The plan from `from` to `until` (pure): scene seconds without a remap, output seconds with one (C3).
 */
export function planPlayback(clips: readonly AudioClip[], imports: Imports, from: number, until = Number.POSITIVE_INFINITY,
  remap?: PlanRemap, spaces?: ReadonlyMap<string, ItemSpace>): PlayItem[] {
  const items: PlayItem[] = [];
  for (const clip of clips) {
    const length = clipLength(clip, imports);
    let item: PlayItem | null;
    if (!remap || remap.map.identity || clip.timeBase === 'output') item = planPlain(clip, clip.start, length, from, until);
    else if (remap.pitch) item = planRemapped(clip, length, remap.map, from, until);
    else item = planPlain(clip, outputAt(remap.map, clip.start), length, from, until);
    const space = spaces?.get(clip.id);
    if (item && space && !isNeutralSpace(space)) item.space = space;
    if (item) items.push(item);
  }
  return items.sort((a, b) => a.when - b.when || a.clipId.localeCompare(b.clipId));
}

/** QR10: the item's room chain after its gain: low-pass (muffle) → pan → direct gain → destination, plus the reverb send. */
function connectSpace(ctx: BaseAudioContext, from: AudioNode, space: ItemSpace, destination: AudioNode, rooms: RoomBus | undefined): void {
  let node: AudioNode = from;
  if (space.cutoff > 0) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = space.cutoff;
    lp.Q.value = 0.7;
    node = node.connect(lp);
  }
  const direct = ctx.createGain();
  direct.gain.value = space.gain;
  if (Math.abs(space.pan) > 1e-6 && typeof ctx.createStereoPanner === 'function') {
    const pan = ctx.createStereoPanner();
    pan.pan.value = space.pan;
    node.connect(pan).connect(direct).connect(destination);
  } else node.connect(direct).connect(destination);
  const reverb = space.room !== undefined && space.send > 0 ? rooms?.input(space.room) : null;
  if (reverb) {
    const send = ctx.createGain();
    send.gain.value = space.send;
    node.connect(send).connect(reverb);
  }
}

/** Schedules one item on a context: source → gain (automation) → destination, starting at context time `t0 + when`. */
function scheduleItem(ctx: BaseAudioContext, item: PlayItem, buffer: AudioBuffer, t0: number, destination: AudioNode, rooms?: RoomBus): AudioBufferSourceNode {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  const at = t0 + item.when;
  const [first, ...rest] = item.gains;
  gain.gain.setValueAtTime(first?.[1] ?? 1, at);
  for (const [dt, g] of rest) gain.gain.linearRampToValueAtTime(g, at + dt);
  source.connect(gain);
  if (item.space) connectSpace(ctx, gain, item.space, destination, rooms);
  else gain.connect(destination);
  const offset = Math.min(Math.max(0, item.offset), Math.max(0, buffer.duration - 1e-4));
  if (item.rates?.length) {
    // C3: the rate steps follow the remap; the source stops when its output span ends.
    for (const [dt, rate] of item.rates) source.playbackRate.setValueAtTime(rate, at + dt);
    source.start(at, offset);
    source.stop(at + (item.span ?? item.duration));
    return source;
  }
  source.start(at, offset, Math.max(0, Math.min(item.duration, buffer.duration - offset)));
  return source;
}

export type BufferFor = (clipId: string) => AudioBuffer | null;

/** Live playback on an AudioContext created on the first user gesture. */
export class LiveMixer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private previews: AudioBufferSourceNode[] = [];
  private rooms: RoomBus | null = null;
  /** §49.1: the playing schedule's context time origin and reverbs (append schedules on them); null when stopped. */
  private session: { t0: number; reverbs: Reverbs | undefined } | null = null;
  /** The master volume (0–1; the game's settings), kept for a context created later. */
  private volume = 1;

  /** The context (created and resumed on demand; browsers need a user gesture first). */
  context(): AudioContext | null {
    if (typeof AudioContext === 'undefined') return null;
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  get currentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** Sets the master volume (0–1) now and for a context made later. */
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
    if (this.master) this.master.gain.value = this.volume;
  }

  /** The master bus (the game's own sounds join the same volume), or null before the first gesture. */
  get output(): GainNode | null {
    return this.master;
  }

  /**
   * Stops what plays and schedules `items` (planned from scene time `from`). Returns the context time that matches
   * `from`, so the caller can follow drift, or null without Web Audio.
   */
  play(items: readonly PlayItem[], bufferFor: BufferFor, lead = 0.02, reverbs?: Reverbs): number | null {
    this.stop();
    const ctx = this.context();
    if (!ctx || !this.master) return null;
    const t0 = ctx.currentTime + lead;
    this.session = { t0, reverbs };
    this.schedule(ctx, items, bufferFor, t0);
    return t0;
  }

  /**
   * §49.1: schedules more items of the plan `play` started (their `when` counts from the same `from`), without stopping
   * what plays. False when nothing is playing.
   */
  append(items: readonly PlayItem[], bufferFor: BufferFor): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.session) return false;
    this.schedule(ctx, items, bufferFor, this.session.t0);
    return true;
  }

  private schedule(ctx: AudioContext, items: readonly PlayItem[], bufferFor: BufferFor, t0: number): void {
    if (!this.master) return;
    if (!this.rooms && items.some((i) => i.space?.room !== undefined)) this.rooms = new RoomBus(ctx, this.master, this.session?.reverbs);
    for (const item of items) {
      const buffer = bufferFor(item.clipId);
      if (!buffer) continue;
      const source = scheduleItem(ctx, item, buffer, t0, this.master, this.rooms ?? undefined);
      // A long play keeps no ended sources (or their buffers) around.
      source.onended = () => {
        this.sources = this.sources.filter((s) => s !== source);
        source.disconnect();
      };
      this.sources.push(source);
    }
  }

  stop(): void {
    this.session = null;
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Already stopped.
      }
      s.disconnect();
    }
    this.sources = [];
    // The reverb tails of stopped sounds are cut with them.
    this.rooms?.disconnect();
    this.rooms = null;
  }

  /** Plays a buffer once now (previews), on top of the timeline. `exclusive` stops earlier previews. */
  preview(buffer: AudioBuffer, o: { volume?: number; exclusive?: boolean } = {}): void {
    const ctx = this.context();
    if (!ctx || !this.master) return;
    if (o.exclusive) this.stopPreviews();
    const item: PlayItem = { clipId: 'preview', when: 0, offset: 0, duration: buffer.duration, gains: [[0, o.volume ?? 1]] };
    const node = scheduleItem(ctx, item, buffer, ctx.currentTime + 0.01, this.master);
    this.previews.push(node);
    node.onended = () => {
      this.previews = this.previews.filter((n) => n !== node);
      node.disconnect();
    };
  }

  stopPreviews(): void {
    for (const n of this.previews) {
      try {
        n.stop();
      } catch {
        // Already stopped.
      }
    }
    this.previews = [];
  }
}

/**
 * The export mixdown (SPEC §27): every clip in `range` on an OfflineAudioContext (scene seconds, or output seconds with
 * `o.remap`, C3). Missing buffers are skipped. Browser only.
 */
export async function renderMixdown(clips: readonly AudioClip[], imports: Imports, bufferFor: BufferFor,
  range: [number, number], o: {
    sampleRate?: number; channels?: number; remap?: PlanRemap; spaces?: ReadonlyMap<string, ItemSpace>; reverbs?: Reverbs;
  } = {}): Promise<AudioBuffer> {
  const sampleRate = o.sampleRate ?? SAMPLE_RATE;
  const length = Math.max(1, Math.ceil((range[1] - range[0]) * sampleRate));
  const ctx = new OfflineAudioContext(o.channels ?? 2, length, sampleRate);
  const rooms = new RoomBus(ctx, ctx.destination, o.reverbs);
  for (const item of planPlayback(clips, imports, range[0], range[1], o.remap, o.spaces)) {
    const buffer = bufferFor(item.clipId);
    if (buffer) scheduleItem(ctx, item, buffer, 0, ctx.destination, rooms);
  }
  return await ctx.startRendering();
}

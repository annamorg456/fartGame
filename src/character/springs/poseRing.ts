// The shared pose ring (PERF7, SPEC §45.7): one character's pose samples on the absolute 30 Hz grid, shared by the
// spring windows of FLESH1 (region anchors, channel 0) and HAIR1 (chain nodes, channel 1). Each grid time is posed
// once per key and written into every channel, so the two windows never pose the same time twice. A frame budget caps
// how many new poses one frame may take: Infinity on exact paths (renders, scans, cloth recording, Final), a few in
// the editor, where a window that is still missing samples holds its last offsets (progressive refinement, newest
// samples first). Records are pooled: steady playback allocates nothing. Pure: no three.js.
//   ring.configure([anchorFloats, nodeFloats]);
//   ring.invalidate(a, b, c);              // anything the posed motion depends on (revisions)
//   ring.beginFrame(poser, budget);        // poser(t, channels) poses the skeleton at t and fills every channel
//   filter.offsetsFrom(t, ring.channel(0), out);
//   ring.prune(lo, hi);

import { springCounters } from './stats.ts';

/** Grid rate of every spring window's samples (Hz). */
export const GRID_RATE = 30;

/** Poses the skeleton at scene time `t` and writes every channel of one record. */
export type RingPoser = (t: number, channels: readonly Float32Array[]) => void;

/** One channel of the ring as a spring window reads it. */
export interface GridChannel {
  /** Bumped whenever the ring dropped its samples (the window's cached offsets are stale then). */
  readonly epoch: number;
  /** The channel's floats at a grid index (clamped to ≥ 0), posing it when allowed; null when the budget is spent. */
  at(index: number): Float32Array | null;
}

/**
 * How a character's spring windows run (profile.springs): 'exact' poses every missing sample now (renders, scans,
 * cloth recording, Final), 'progressive' takes at most PROGRESSIVE_POSES new samples a frame (newest first) and holds
 * the last offsets until the window is complete, 'frozen' keeps the last offsets (the interaction tier).
 */
export type SpringMode = 'exact' | 'frozen' | 'progressive';

/** New pose samples per character and frame in the 'progressive' mode (a full HAIR1 window of 32 in 6 frames). */
export const PROGRESSIVE_POSES = 6;

export class PoseRing {
  private sizes: number[] = [];
  private readonly records = new Map<number, Float32Array[]>();
  private readonly pool: Float32Array[][] = [];
  private keyA = Number.NaN;
  private keyB = Number.NaN;
  private keyC = Number.NaN;
  private poser: RingPoser | null = null;
  private budget = Number.POSITIVE_INFINITY;
  private readonly views: GridChannel[] = [];
  /** Bumped by every drop of the samples. */
  epoch = 0;
  /** New poses since beginFrame. */
  poses = 0;
  /** A window asked for a sample the budget did not allow (it holds its last offsets this frame). */
  starved = false;

  /** Floats per channel; a different layout drops every record. */
  configure(sizes: readonly number[]): void {
    if (sizes.length === this.sizes.length && sizes.every((n, i) => n === this.sizes[i])) return;
    this.sizes = [...sizes];
    this.records.clear();
    this.pool.length = 0;
    this.epoch++;
    while (this.views.length < sizes.length) this.views.push(this.view(this.views.length));
  }

  /** Drops every sample when the key (three revisions) differs from the last one. */
  invalidate(a: number, b: number, c: number): void {
    if (a === this.keyA && b === this.keyB && c === this.keyC) return;
    this.keyA = a;
    this.keyB = b;
    this.keyC = c;
    this.clear();
  }

  clear(): void {
    for (const record of this.records.values()) this.pool.push(record);
    this.records.clear();
    this.epoch++;
  }

  /** Starts a frame: who poses and how many new poses this frame may take (Infinity = every missing sample). */
  beginFrame(poser: RingPoser, budget = Number.POSITIVE_INFINITY): void {
    this.poser = poser;
    this.budget = budget;
    this.poses = 0;
    this.starved = false;
  }

  has(index: number): boolean {
    return this.records.has(Math.max(0, index));
  }

  get size(): number {
    return this.records.size;
  }

  channel(c: number): GridChannel {
    const view = this.views[c];
    if (!view) throw new Error(`Pose ring has no channel ${c}`);
    return view;
  }

  /** The record at a grid index (clamped to ≥ 0), posed now when missing and the budget allows. */
  record(index: number): Float32Array[] | null {
    const i = Math.max(0, index);
    let record = this.records.get(i);
    if (record) return record;
    if (!this.poser || this.poses >= this.budget) {
      this.starved = true;
      return null;
    }
    record = this.pool.pop() ?? this.sizes.map((n) => new Float32Array(n));
    this.poser(i / GRID_RATE, record);
    this.poses++;
    springCounters.poses++;
    this.records.set(i, record);
    return record;
  }

  /** Keeps the records with lo ≤ index ≤ hi (the rest go back to the pool). */
  prune(lo: number, hi: number): void {
    for (const [k, record] of this.records) {
      if (k >= lo && k <= hi) continue;
      this.records.delete(k);
      this.pool.push(record);
    }
  }

  private view(c: number): GridChannel {
    const epoch = (): number => this.epoch;
    const at = (index: number): Float32Array | null => this.record(index)?.[c] ?? null;
    return {
      get epoch() {
        return epoch();
      },
      at,
    };
  }
}

// Time remap (SPEC §26.2, C3). Output time τ is what the viewer sees and the ruler shows; scene time is t = R(τ), a
// monotone piecewise-linear map. Ranges are stored in scene seconds: a slow-mo plays the scene range [start, end] at
// `speed` (so it lasts (end − start) / speed in the output), a freeze holds the scene instant `at` for `hold` output
// seconds (slope 0). Every sampler takes scene time; only the freeze crash zoom and output-time audio read τ.
// Pure (no three.js, no React): the timeline, the playback clock, the audio plan and the offline render share it.
import type { TimeRemapRange } from '../animation/timeline/model.ts';

export const SLOWMO_SPEED_RANGE = [0.25, 0.75] as const;
export const FREEZE_HOLD_RANGE = [0.1, 10] as const;
export const DEFAULT_SLOWMO = { speed: 0.5, length: 1 } as const;
export const DEFAULT_FREEZE = { hold: 1.5 } as const;

/** One linear piece: output [t0, t1) maps to scene s0 + (τ − t0) · rate. The last piece extends to +∞ at rate 1. */
export interface RemapSegment {
  t0: number;
  t1: number;
  s0: number;
  rate: number;
  /** The range that makes this piece (absent = normal speed). */
  rangeId?: string;
}

export interface TimeMap {
  segments: RemapSegment[];
  /** True when there is no remap (R is the identity). */
  identity: boolean;
}

const EPS = 1e-9;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** Scene seconds a range covers: [start, end] for a slow-mo, the instant [at, at] for a freeze. */
export function rangeScene(range: TimeRemapRange): [number, number] {
  return range.type === 'slowmo' ? [range.start, range.end] : [range.at, range.at];
}

/**
 * Clean ranges: speeds and holds clamped, ranges inside [0, duration], sorted by scene time; a slow-mo overlapping an
 * earlier one is cut to start where that one ends (dropped when nothing is left); a freeze inside a slow-mo is kept
 * (it splits the slow-mo); two freezes at the same instant keep the first.
 */
export function sanitizeRemap(ranges: readonly TimeRemapRange[], duration: number): TimeRemapRange[] {
  const sorted = [...ranges]
    .map((r): TimeRemapRange => (r.type === 'slowmo'
      ? { ...r, start: round6(clamp(Math.min(r.start, r.end), 0, duration)), end: round6(clamp(Math.max(r.start, r.end), 0, duration)),
        speed: clamp(r.speed, SLOWMO_SPEED_RANGE[0], SLOWMO_SPEED_RANGE[1]) }
      : { ...r, at: round6(clamp(r.at, 0, duration)), hold: round6(clamp(r.hold, FREEZE_HOLD_RANGE[0], FREEZE_HOLD_RANGE[1])) }))
    .sort((a, b) => rangeScene(a)[0] - rangeScene(b)[0] || a.id.localeCompare(b.id));
  const out: TimeRemapRange[] = [];
  let slowEnd = -1;
  const freezes = new Set<number>();
  for (const r of sorted) {
    if (r.type === 'slowmo') {
      const start = Math.max(r.start, slowEnd);
      if (r.end - start < 1e-3) continue;
      out.push(start === r.start ? r : { ...r, start });
      slowEnd = r.end;
    } else {
      if (freezes.has(r.at)) continue;
      freezes.add(r.at);
      out.push(r);
    }
  }
  return out;
}

/** Builds the piecewise-linear map of (clean, sorted) ranges. */
export function buildTimeMap(ranges: readonly TimeRemapRange[]): TimeMap {
  if (ranges.length === 0) return { segments: [{ t0: 0, t1: Infinity, s0: 0, rate: 1 }], identity: true };
  // Breakpoints in scene time with the rate that applies after each, plus the freezes at their instants.
  const slows = ranges.filter((r): r is Extract<TimeRemapRange, { type: 'slowmo' }> => r.type === 'slowmo');
  const freezes = ranges.filter((r): r is Extract<TimeRemapRange, { type: 'freeze' }> => r.type === 'freeze')
    .sort((a, b) => a.at - b.at);
  const marks = new Set<number>([0]);
  for (const s of slows) {
    marks.add(s.start);
    marks.add(s.end);
  }
  for (const f of freezes) marks.add(f.at);
  const points = [...marks].sort((a, b) => a - b);
  const slowAt = (t: number): (typeof slows)[number] | undefined => slows.find((s) => t >= s.start - EPS && t < s.end - EPS);
  const segments: RemapSegment[] = [];
  let tau = 0;
  for (let i = 0; i < points.length; i++) {
    const s0 = points[i]!;
    const freeze = freezes.find((f) => Math.abs(f.at - s0) < EPS);
    if (freeze) {
      segments.push({ t0: tau, t1: tau + freeze.hold, s0, rate: 0, rangeId: freeze.id });
      tau += freeze.hold;
    }
    const next = points[i + 1];
    const slow = slowAt(s0);
    const rate = slow ? slow.speed : 1;
    if (next === undefined) {
      segments.push({ t0: tau, t1: Infinity, s0, rate: 1 });
      break;
    }
    const length = (next - s0) / rate;
    if (length > EPS) {
      segments.push({ t0: tau, t1: tau + length, s0, rate, rangeId: slow?.id });
      tau += length;
    }
  }
  return { segments, identity: false };
}

const cache = new WeakMap<readonly TimeRemapRange[], TimeMap>();

/** The map of a timeline's remap rows, cached per (immutable) ranges array. */
export function timeMapOf(timeline: { timeRemap: readonly TimeRemapRange[]; duration: number }): TimeMap {
  let map = cache.get(timeline.timeRemap);
  if (!map) {
    map = buildTimeMap(sanitizeRemap(timeline.timeRemap, timeline.duration));
    cache.set(timeline.timeRemap, map);
  }
  return map;
}

function segmentAt(map: TimeMap, tau: number): RemapSegment {
  const segs = map.segments;
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid]!.t0 <= tau + EPS) lo = mid;
    else hi = mid - 1;
  }
  return segs[lo]!;
}

/** Scene time at output time τ: t = R(τ). */
export function sceneAt(map: TimeMap, tau: number): number {
  if (map.identity) return Math.max(0, tau);
  const tauc = Math.max(0, tau);
  const seg = segmentAt(map, tauc);
  return seg.s0 + (tauc - seg.t0) * seg.rate;
}

/** Scene seconds per output second at τ (1 normal, the slow-mo speed, 0 in a freeze). */
export function rateAt(map: TimeMap, tau: number): number {
  return map.identity ? 1 : segmentAt(map, Math.max(0, tau)).rate;
}

/**
 * Output time of scene time t (the inverse lookup for drawing and placing keys). At a freeze's instant 'first' is the
 * start of the hold and 'last' its end.
 */
export function outputAt(map: TimeMap, t: number, edge: 'first' | 'last' = 'first'): number {
  if (map.identity) return Math.max(0, t);
  const tc = Math.max(0, t);
  const segs = map.segments;
  if (edge === 'first') {
    for (const seg of segs) {
      const sEnd = seg.rate > 0 ? seg.s0 + (seg.t1 - seg.t0) * seg.rate : seg.s0;
      if (tc < seg.s0 - EPS) continue;
      if (seg.rate === 0) {
        if (Math.abs(tc - seg.s0) < 1e-7) return seg.t0;
        continue;
      }
      if (tc <= sEnd + EPS) return seg.t0 + (tc - seg.s0) / seg.rate;
    }
  } else {
    for (let i = segs.length - 1; i >= 0; i--) {
      const seg = segs[i]!;
      if (tc < seg.s0 - EPS) continue;
      if (seg.rate === 0) {
        if (Math.abs(tc - seg.s0) < 1e-7) return seg.t1;
        continue;
      }
      const sEnd = seg.s0 + (seg.t1 - seg.t0) * seg.rate;
      if (tc <= sEnd + EPS) return seg.t0 + (tc - seg.s0) / seg.rate;
    }
  }
  return tc;
}

/** Output length of a scene duration (a freeze at the very end counts). */
export function outputDuration(map: TimeMap, sceneDuration: number): number {
  return outputAt(map, sceneDuration, 'last');
}

/** Output seconds a range occupies on the Time remap row. */
export function rangeOutput(map: TimeMap, range: TimeRemapRange): [number, number] {
  const [a, b] = rangeScene(range);
  return [outputAt(map, a, 'first'), outputAt(map, b, 'last')];
}

/** The freeze hold at τ, with the output seconds since it began, or null. */
export function freezeAt(map: TimeMap, ranges: readonly TimeRemapRange[], tau: number): { range: Extract<TimeRemapRange, { type: 'freeze' }>; local: number } | null {
  if (map.identity) return null;
  const seg = segmentAt(map, Math.max(0, tau));
  if (seg.rate !== 0 || !seg.rangeId) return null;
  const range = ranges.find((r) => r.id === seg.rangeId);
  return range?.type === 'freeze' ? { range, local: tau - seg.t0 } : null;
}

/** Crash zoom of a freeze (optional): the focal punches in ×2.2 over the first 0.2 s of the hold (ease-in), then holds. */
export const FREEZE_ZOOM = { factor: 2.2, duration: 0.2 } as const;

/** Focal multiplier at output time τ from a freeze's crash zoom (1 elsewhere). */
export function freezeZoomAt(map: TimeMap, ranges: readonly TimeRemapRange[], tau: number): number {
  const f = freezeAt(map, ranges, tau);
  if (!f || !f.range.crashZoom) return 1;
  const p = clamp(f.local / FREEZE_ZOOM.duration, 0, 1);
  return 1 + (FREEZE_ZOOM.factor - 1) * p * p * p;
}

/**
 * The output pieces of a scene interval [a, b] (clip audio with "pitch follows slow-mo"): each piece has its output
 * start/end, the scene time at its start and the rate. Freezes inside give rate-0 pieces.
 */
export function outputPieces(map: TimeMap, a: number, b: number): Array<{ t0: number; t1: number; s0: number; rate: number }> {
  if (map.identity) return b > a ? [{ t0: a, t1: b, s0: a, rate: 1 }] : [];
  const pieces: Array<{ t0: number; t1: number; s0: number; rate: number }> = [];
  const t0 = outputAt(map, a, 'first');
  const t1 = outputAt(map, b, 'first');
  for (const seg of map.segments) {
    const lo = Math.max(seg.t0, t0);
    const hi = Math.min(seg.t1, t1);
    if (hi - lo <= 1e-7) continue;
    pieces.push({ t0: lo, t1: hi, s0: seg.s0 + (lo - seg.t0) * seg.rate, rate: seg.rate });
  }
  return pieces;
}

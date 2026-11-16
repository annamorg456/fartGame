// Windowed live scheduling (SPEC §49.1): live playback plans every clip from the playhead (cheap, pure) but hands
// the LiveMixer only the items starting within LIVE_WINDOW_S of it, then tops up as the playhead advances, so the
// first Play of a long document renders the sounds of half a minute, not of the whole film. Each item is scheduled
// exactly once; the export mixdown never windows (it schedules the whole range at once). Pure, unit-tested.

/** Seconds of sound scheduled ahead of the playhead. */
export const LIVE_WINDOW_S = 30;
/** Top up once less than this is scheduled ahead (about every 5 s while playing). */
export const LIVE_REFILL_S = 25;

/**
 * The end index (exclusive) of the items, sorted by `when`, that start before `until`, scanning from index `from`.
 * Items [from, end) are the next batch to schedule.
 */
export function windowEnd(items: ReadonlyArray<{ when: number }>, from: number, until: number): number {
  let i = Math.max(0, from);
  while (i < items.length && items[i]!.when < until) i++;
  return i;
}

/**
 * The new scheduled horizon (seconds after the plan's start) once less than LIVE_REFILL_S remains ahead of `elapsed`,
 * or null (enough is scheduled, or everything up to `total` already is).
 */
export function refillHorizon(horizon: number, elapsed: number, total: number): number | null {
  if (horizon >= total) return null;
  if (horizon - elapsed >= LIVE_REFILL_S) return null;
  return Math.min(total, elapsed + LIVE_WINDOW_S);
}

/** The first window's horizon: LIVE_WINDOW_S, or the whole remaining length when that is shorter. */
export const firstHorizon = (total: number): number => Math.min(Math.max(0, total), LIVE_WINDOW_S);

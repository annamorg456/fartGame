// CPU time per frame driver (PERF1, SPEC §45.1): frame callbacks run through useTimedFrame.ts with a name (characters, subdivision,
// blankets, particles, timeline, …); each frame adds up the milliseconds per name (several instances of one view
// share a name) and the perf probe closes the frame into a rolling table for the HUD. Off unless the perf probe
// enabled it (then a wrapper costs two performance.now() calls). React-free.
import { RollingTable, type TableRow } from './frameStats.ts';

const frame = new Map<string, number>();
const table = new RollingTable(60);
let frameStart = 0;
const frameTotals = new RollingTable(60);

export const cpuScopes = {
  /** Set by the perf probe (dev builds and ?perf). */
  enabled: false,
  /** Adds `ms` to `name` in this frame. */
  add(name: string, ms: number): void {
    frame.set(name, (frame.get(name) ?? 0) + ms);
  },
  /** Opens the frame (the probe, first callback of the frame). */
  beginFrame(): void {
    frameStart = performance.now();
  },
  /** Closes the frame (after the render): the per-name totals go into the table. */
  endFrame(): void {
    if (!cpuScopes.enabled) return;
    table.push(new Map(frame));
    frameTotals.push(new Map([['frame', performance.now() - frameStart]]));
    frame.clear();
  },
  /** Average ms per frame per system, largest first. */
  rows(): TableRow[] {
    return table.rows();
  },
  /** Average CPU ms of the whole frame (callbacks and render submission). */
  frameMs(): number {
    return frameTotals.total();
  },
  reset(): void {
    frame.clear();
    table.clear();
    frameTotals.clear();
  },
};


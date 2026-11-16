// Hitches (PERF1, SPEC §45.1): a Long Animation Frames (LoAF) observer keeps the 20 worst frames over 50 ms with their
// script attribution (where the time went: source, function, invoker), for the HUD and the perf report. Chromium only;
// elsewhere it stays empty. React-free.

export interface LongFrame {
  /** ms since page load. */
  start: number;
  duration: number;
  /** Time blocked from input (ms). */
  blocking: number;
  /** The heaviest scripts of the frame. */
  scripts: Array<{ ms: number; source: string; invoker: string }>;
}

interface LoafScript {
  duration: number;
  invoker?: string;
  sourceURL?: string;
  sourceFunctionName?: string;
  sourceCharPosition?: number;
}

interface LoafEntry extends PerformanceEntry {
  blockingDuration?: number;
  scripts?: LoafScript[];
}

const KEEP = 20;
const worst: LongFrame[] = [];
let observer: PerformanceObserver | null = null;
let count = 0;

function shortSource(script: LoafScript): string {
  const file = (script.sourceURL ?? '').split('/').pop() ?? '';
  const fn = script.sourceFunctionName ? `${script.sourceFunctionName} ` : '';
  return `${fn}${file}${script.sourceCharPosition !== undefined && script.sourceCharPosition >= 0 ? `:${script.sourceCharPosition}` : ''}`.trim();
}

/** Pure: keeps the `keep` longest frames (longest first). */
export function keepWorst(list: LongFrame[], frame: LongFrame, keep = KEEP): void {
  list.push(frame);
  list.sort((a, b) => b.duration - a.duration);
  if (list.length > keep) list.length = keep;
}

export const loaf = {
  /** Starts observing (no-op where the entry type is not supported). */
  start(): void {
    if (observer || typeof PerformanceObserver === 'undefined') return;
    if (!PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) return;
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as LoafEntry[]) {
        count++;
        const scripts = (entry.scripts ?? [])
          .slice()
          .sort((a, b) => b.duration - a.duration)
          .slice(0, 3)
          .map((s) => ({ ms: s.duration, source: shortSource(s), invoker: s.invoker ?? '' }));
        keepWorst(worst, { start: entry.startTime, duration: entry.duration, blocking: entry.blockingDuration ?? 0, scripts });
      }
    });
    observer.observe({ type: 'long-animation-frame', buffered: true });
  },
  /** The worst long frames so far (longest first). */
  worst(): readonly LongFrame[] {
    return worst;
  },
  /** Long frames seen since start. */
  count(): number {
    return count;
  },
  reset(): void {
    worst.length = 0;
    count = 0;
  },
};

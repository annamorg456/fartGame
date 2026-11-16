// In-flight asset loads (B15, SPEC §27): the GLB, texture and HDRI caches report every network load here, so the
// offline renderer can wait until nothing is loading before it renders ("every asset is loaded before frame 0").
// `started` counts every load ever started: a render compares it before and after a wait to see if loads chained.

let inFlight = 0;
let started = 0;
let waiters: Array<() => void> = [];
/** PERF5: told when a load starts or settles (the demand frame loop draws what arrived). */
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function settle(): void {
  inFlight = Math.max(0, inFlight - 1);
  notify();
  if (inFlight > 0) return;
  const ready = waiters;
  waiters = [];
  for (const resolve of ready) resolve();
}

/** Reports a load; returns the same promise. */
export function trackLoad<T>(promise: Promise<T>): Promise<T> {
  inFlight++;
  started++;
  notify();
  promise.then(settle, settle);
  return promise;
}

export const loadTracker = {
  get inFlight(): number {
    return inFlight;
  },
  get started(): number {
    return started;
  },
  /** PERF5: called on every start and settle; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Resolves when no load is in flight (at once when idle). */
  idle(): Promise<void> {
    if (inFlight === 0) return Promise.resolve();
    return new Promise((resolve) => waiters.push(resolve));
  },
};

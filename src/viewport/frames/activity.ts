// The frame activity registry (PERF5, SPEC §45.5). The editor Canvas draws on demand: a frame only runs when
// something asked for one. Store changes invalidate through the hub (InvalidateHub.tsx); everything that moves on
// its own asks here:
// - holdFrames(key): frames every display refresh until the release is called (playback, loading, live previews);
// - pulseFrames(ms): frames for a while (a settle tail after a change);
// - requestFrame(): one more frame (call it from a frame callback while something is still settling: crossfades,
//   shadow settle frames, stack settles, fly easing; outside a frame it starts one).
// Under frameloop 'never' (offline renders, contact scans, the loading screen's preparation) R3F ignores the requests,
// so the hosts stay in control. React-free.

type Invalidate = () => void;

let invalidate: Invalidate | null = null;
const holds = new Map<string, number>();
let pulseUntil = 0;
/** Frames requested through this module since load (HUD and tests). */
let requested = 0;
const listeners = new Set<() => void>();

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function notify(): void {
  for (const listener of listeners) listener();
}

/** The viewport binds R3F's invalidate (null when it unmounts). */
export function bindInvalidate(fn: Invalidate | null): void {
  invalidate = fn;
  if (fn && (holds.size > 0 || pulseUntil > now())) fn();
}

/** One more frame (from a frame callback: the frame after this one). */
export function requestFrame(): void {
  requested++;
  invalidate?.();
}

/** Frames every refresh until the returned release runs (reference-counted per key). */
export function holdFrames(key: string): () => void {
  holds.set(key, (holds.get(key) ?? 0) + 1);
  if (holds.get(key) === 1) notify();
  invalidate?.();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (holds.get(key) ?? 1) - 1;
    if (n > 0) holds.set(key, n);
    else {
      holds.delete(key);
      notify();
    }
    // One more frame shows the state the hold ended in.
    invalidate?.();
  };
}

/** Holds frames for `key` while `on` (idempotent; for subscriptions that report a state, not events). */
const toggles = new Map<string, () => void>();
export function setFrameHold(key: string, on: boolean): void {
  const release = toggles.get(key);
  if (on && !release) toggles.set(key, holdFrames(key));
  else if (!on && release) {
    toggles.delete(key);
    release();
  }
}

/** Frames for the next `ms` milliseconds (extends, never shortens). */
export function pulseFrames(ms: number): void {
  pulseUntil = Math.max(pulseUntil, now() + ms);
  invalidate?.();
}

export const frameActivity = {
  /** True while a hold or a pulse wants continuous frames. */
  continuous(at: number = now()): boolean {
    return holds.size > 0 || at < pulseUntil;
  },
  /** The held keys (HUD, debugging). */
  holds(): string[] {
    return [...holds.keys()];
  },
  get requested(): number {
    return requested;
  },
  /** Called when the set of held keys changes. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Tests: forget every hold and pulse. */
  reset(): void {
    holds.clear();
    toggles.clear();
    pulseUntil = 0;
    requested = 0;
  },
};

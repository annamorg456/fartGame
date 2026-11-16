// Long renders in the background (SPEC §49.1): the render loop yields with a MessageChannel task (chained timers are
// throttled in a hidden tab, to about one wake-up a minute after five minutes), and a screen wake lock is held while
// a render runs so the display does not sleep or lock (which hides the page) during a render of hours. Neither
// changes a pixel: the frames are the same, only the waits between them are.

type Resolve = () => void;
let channel: MessageChannel | null = null;
const waiting: Resolve[] = [];

/** Resolves on a new task (lets the page paint and other tasks run); not throttled in a background tab. */
export function nextTask(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((resolve) => setTimeout(resolve, 0));
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
    // Node (tests) keeps the process alive for an open port; browsers have no unref.
    (channel.port1 as MessagePort & { unref?: () => void }).unref?.();
  }
  const port = channel.port2;
  return new Promise((resolve) => {
    waiting.push(resolve);
    port.postMessage(null);
  });
}

/** The parts of `navigator` and `document` the wake lock uses (injectable for tests). */
export interface WakeLockEnv {
  wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void>; released?: boolean }> };
  visible(): boolean;
  onVisible(listener: () => void): () => void;
}

function browserEnv(): WakeLockEnv | null {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return null;
  return {
    wakeLock: 'wakeLock' in navigator ? navigator.wakeLock : undefined,
    visible: () => document.visibilityState === 'visible',
    onVisible: (listener) => {
      const handler = (): void => {
        if (document.visibilityState === 'visible') listener();
      };
      document.addEventListener('visibilitychange', handler);
      return () => document.removeEventListener('visibilitychange', handler);
    },
  };
}

/**
 * Holds a screen wake lock until the returned function runs. The browser drops the lock when the page is hidden, so it
 * is requested again when the page is visible again. Unsupported or refused requests are ignored.
 */
export function holdWakeLock(env: WakeLockEnv | null = browserEnv()): () => void {
  const api = env?.wakeLock;
  if (!env || !api) return () => undefined;
  let held: { release(): Promise<void>; released?: boolean } | null = null;
  let done = false;
  let asking = false;
  const request = (): void => {
    if (done || asking || !env.visible() || (held && !held.released)) return;
    asking = true;
    try {
      api.request('screen').then((lock) => {
        asking = false;
        if (done) void lock.release().catch(() => undefined);
        else held = lock;
      }, () => {
        asking = false;
      });
    } catch {
      // Not allowed here (an iframe policy, an old browser): the render runs without it.
      asking = false;
    }
  };
  const stopListening = env.onVisible(request);
  request();
  return () => {
    if (done) return;
    done = true;
    stopListening();
    const lock = held;
    held = null;
    if (lock && !lock.released) void lock.release().catch(() => undefined);
  };
}

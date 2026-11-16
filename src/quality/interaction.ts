// The interaction tier (PERF5, SPEC §45.5): what the user is doing right now. Orbiting, a gizmo drag, a slider or a
// number-field drag, timeline scrubbing and fly navigation each begin a named source and end it on release; the
// editor stays 'interacting' while any source is held and for RELEASE_MS after the last one ends, then the next frame
// is a full-quality one (progressive refinement). A watchdog drops sources held for WATCHDOG_MS without any pointer or
// key activity (a lost pointerup must not keep the editor degraded). The tier only feeds the editor profile
// (editor.ts); a render session replaces the whole profile, so renders never see it. React-free (zustand/vanilla).
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { EditorTier } from './editor.ts';

/** About this long after the last release the full-quality frame is drawn. */
export const RELEASE_MS = 250;
/** A source held this long with no pointer or key activity is dropped (and logged). */
export const WATCHDOG_MS = 10_000;

export interface InteractionState {
  /** The held sources (orbit, gizmo, pointer, fly, …). */
  sources: readonly string[];
  /** A source is held, or the last one ended less than RELEASE_MS ago. */
  interacting: boolean;
}

export interface InteractionClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const browserClock: InteractionClock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface Interaction {
  store: StoreApi<InteractionState>;
  /** A source starts (idempotent per name). */
  begin(source: string): void;
  /** A source ends; the tier drops RELEASE_MS after the last one. */
  end(source: string): void;
  /** Drops every source at once, without the release delay (hosts that take over the viewport). */
  cancelAll(): void;
  /** Pointer or key activity (feeds the watchdog). */
  touch(): void;
  /** Drops the sources when nothing touched them for WATCHDOG_MS; returns the dropped names. */
  checkWatchdog(): string[];
  isInteracting(): boolean;
}

/** A fresh interaction store (tests pass a manual clock). */
export function createInteraction(clock: InteractionClock = browserClock): Interaction {
  const store = createStore<InteractionState>()(() => ({ sources: [], interacting: false }));
  let release: unknown = null;
  let watchdog: unknown = null;
  let lastActivity = clock.now();

  const clearRelease = (): void => {
    if (release !== null) clock.clearTimeout(release);
    release = null;
  };
  const clearWatchdog = (): void => {
    if (watchdog !== null) clock.clearTimeout(watchdog);
    watchdog = null;
  };
  const armWatchdog = (): void => {
    clearWatchdog();
    watchdog = clock.setTimeout(() => {
      watchdog = null;
      if (api.checkWatchdog().length === 0 && store.getState().sources.length > 0) armWatchdog();
    }, WATCHDOG_MS);
  };

  const api: Interaction = {
    store,
    begin(source) {
      lastActivity = clock.now();
      clearRelease();
      const { sources, interacting } = store.getState();
      if (sources.includes(source) && interacting) return;
      store.setState({ sources: sources.includes(source) ? sources : [...sources, source], interacting: true });
      armWatchdog();
    },
    end(source) {
      const { sources } = store.getState();
      if (!sources.includes(source)) return;
      const next = sources.filter((s) => s !== source);
      store.setState({ sources: next });
      if (next.length > 0) return;
      clearWatchdog();
      clearRelease();
      release = clock.setTimeout(() => {
        release = null;
        if (store.getState().sources.length === 0) store.setState({ interacting: false });
      }, RELEASE_MS);
    },
    cancelAll() {
      clearRelease();
      clearWatchdog();
      const { sources, interacting } = store.getState();
      if (sources.length > 0 || interacting) store.setState({ sources: [], interacting: false });
    },
    touch() {
      lastActivity = clock.now();
    },
    checkWatchdog() {
      const { sources } = store.getState();
      if (sources.length === 0 || clock.now() - lastActivity < WATCHDOG_MS) return [];
      const dropped = [...sources];
      console.warn(`Interaction: dropped ${dropped.join(', ')} (held ${WATCHDOG_MS / 1000} s without input)`);
      api.cancelAll();
      return dropped;
    },
    isInteracting() {
      return store.getState().interacting;
    },
  };
  return api;
}

/** The app's interaction store. */
export const interaction = createInteraction();

/** Pure: the editor tier from what the user does (an interaction wins over playback). */
export function tierFor(interacting: boolean, playing: boolean): EditorTier {
  return interacting ? 'interacting' : playing ? 'playing' : 'idle';
}

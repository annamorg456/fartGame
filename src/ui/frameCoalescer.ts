// PERF8 (SPEC §45.8): coalesced drags. Pointer events can arrive several times per frame; a drag (gizmo, slider,
// number scrub) keeps only its latest change per key and runs it once at the next animation frame. Everything that
// reads or changes the document flushes first: the document store calls `flushFrameWork` before every dispatch,
// transaction step, undo, redo and load (installed by the app, `docs.setBeforeChange`), so the order of changes and
// the one-undo-step-per-drag rule are unchanged, and a render or bake never misses the final value.
const pending = new Map<unknown, () => void>();
let frame = 0;

const raf = (cb: () => void): number =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number);
const caf = (id: number): void => {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id);
};

/** Runs `run` at the next frame, replacing what `key` queued before in this frame. */
export function coalesceFrame(key: unknown, run: () => void): void {
  pending.set(key, run);
  if (!frame) frame = raf(flushFrameWork);
}

/** Runs everything queued now (in queue order). Re-entrant: work queued while flushing waits for the next flush. */
export function flushFrameWork(): void {
  if (frame) {
    caf(frame);
    frame = 0;
  }
  if (pending.size === 0) return;
  const runs = [...pending.values()];
  pending.clear();
  for (const run of runs) run();
}

/** Drops what `key` queued (a cancelled drag). */
export function dropFrameWork(key: unknown): void {
  pending.delete(key);
}

/** Something is queued (tests, the render request guard). */
export const hasFrameWork = (): boolean => pending.size > 0;

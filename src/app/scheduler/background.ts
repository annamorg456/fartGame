// Background slices between frames (PERF6, SPEC §45.6): long main-thread jobs (the cloth sampler's recording) run in
// short slices right after a frame was drawn, within a per-slice budget, so the editor keeps its frame rate. The
// budget is small while the user is at work (recent pointer, wheel or key input) and larger once the editor has been
// left alone; while a pointer is held down (dragging, orbiting) slices wait, up to a deadline so nothing starves.
// React-free.

export const backgroundTuning = {
  /** Slice budget while the user is at work (ms). */
  busyMs: 6,
  /** Slice budget once there was no input for `idleAfterMs` (ms). */
  idleMs: 14,
  idleAfterMs: 1000,
  /** Longest wait for a held pointer before a slice runs anyway (ms). */
  maxWaitMs: 1500,
};

let lastInput = Number.NEGATIVE_INFINITY;
let pointersDown = 0;
let installed = false;

const now = (): number => performance.now();

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const input = (): void => {
    lastInput = now();
  };
  window.addEventListener('pointerdown', () => {
    pointersDown++;
    input();
  }, { capture: true, passive: true });
  const up = (): void => {
    pointersDown = Math.max(0, pointersDown - 1);
    input();
  };
  window.addEventListener('pointerup', up, { capture: true, passive: true });
  window.addEventListener('pointercancel', up, { capture: true, passive: true });
  window.addEventListener('blur', () => {
    pointersDown = 0;
  });
  window.addEventListener('pointermove', (e) => {
    if (e.buttons !== 0) input();
  }, { capture: true, passive: true });
  window.addEventListener('wheel', input, { capture: true, passive: true });
  window.addEventListener('keydown', input, { capture: true, passive: true });
}

/** Milliseconds since the last pointer, wheel or key input (Infinity before any). */
export function sinceInput(): number {
  install();
  return now() - lastInput;
}

/** A pointer is held down somewhere in the page. */
export const pointerHeld = (): boolean => {
  install();
  return pointersDown > 0;
};

const afterFrame = (): Promise<void> => new Promise((resolve) => {
  if (typeof requestAnimationFrame === 'undefined') {
    setTimeout(resolve, 16);
    return;
  }
  requestAnimationFrame(() => {
    // After this refresh's frame callbacks (the viewport draws in one of them): run once the frame is done.
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
});

/**
 * Waits for the next slice: after a frame, not while a pointer is held (at most `maxWaitMs`). Resolves with the
 * slice's budget in ms.
 */
export async function nextSlice(): Promise<number> {
  install();
  const start = now();
  await afterFrame();
  while (pointersDown > 0 && now() - start < backgroundTuning.maxWaitMs) await afterFrame();
  return now() - lastInput >= backgroundTuning.idleAfterMs ? backgroundTuning.idleMs : backgroundTuning.busyMs;
}

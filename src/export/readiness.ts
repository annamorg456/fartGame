// Render readiness (PERF10, SPEC §45.10): a render draws its first frame only once every asset is loaded (the load
// tracker: GLBs, textures, HDRIs, imports, the late skin maps, the subdivision tables) and every registered check is
// satisfied (each character at its requested subdivision level, ...). Bakes (blanket cloth; later ragdolls) wait
// before the render takes the viewport (renderWaits.ts). A timeout stops the render with a message: it never goes on
// at lower detail. Video frames check again before each frame (a load started mid-render is waited for too). No React.
import { loadTracker } from '../assets/loadTracker.ts';

/** A check's state: null = ready, `wait` = not yet (the reason is shown), `fail` = it never will (stop now). */
export type ReadinessState = null | { wait: string } | { fail: string };

export interface ReadinessCheck {
  id: string;
  /** Read after a (non-drawn) step at the sample. */
  state(): ReadinessState;
}

const checks = new Map<string, ReadinessCheck>();

/** Registers a check every render waits for; returns the unregister function. */
export function registerReadiness(check: ReadinessCheck): () => void {
  checks.set(check.id, check);
  return () => {
    if (checks.get(check.id) === check) checks.delete(check.id);
  };
}

/** Longest wait for assets, tables and checks before a render stops (ms). */
export const READY_TIMEOUT_MS = 60_000;

/** A render stopped before drawing because something was not ready (or failed to load). */
export class RenderNotReadyError extends Error {
  /** `timeoutMs`: the wait that ran out (null = a failure, nothing to wait for). */
  constructor(readonly reasons: readonly string[], timeoutMs: number | null) {
    super(timeoutMs !== null
      ? `Render stopped: still not ready after ${Math.round(timeoutMs / 1000)} s (${reasons.join('; ')}). Nothing was rendered at lower quality; try again once loading has finished.`
      : `Render stopped: ${reasons.join('; ')}. Nothing was rendered at lower quality.`);
    this.name = 'RenderNotReadyError';
  }
}

export interface Readiness {
  ready: boolean;
  waiting: string[];
  failed: string[];
}

/** Pure over the inputs: the loads in flight and the registered checks' states. */
export function readinessOf(inFlight: number, states: readonly ReadinessState[]): Readiness {
  const waiting: string[] = [];
  const failed: string[] = [];
  if (inFlight > 0) waiting.push(`${inFlight} asset${inFlight === 1 ? '' : 's'} loading`);
  for (const state of states) {
    if (!state) continue;
    if ('fail' in state) failed.push(state.fail);
    else waiting.push(state.wait);
  }
  return { ready: waiting.length === 0 && failed.length === 0, waiting, failed };
}

/** The current readiness (load tracker plus every registered check). */
export function currentReadiness(): Readiness {
  return readinessOf(loadTracker.inFlight, [...checks.values()].map((c) => c.state()));
}

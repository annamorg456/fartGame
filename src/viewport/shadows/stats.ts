// What the shadow pass (PERF2, ShadowPass.tsx) did in the last finished frame: the perf HUD, the report and the bench
// read it. React-free.

export interface ShadowPassStats {
  /** Shadow-casting lights seen by the first shadow render of the frame. */
  lights: number;
  /** Maps rendered. */
  updated: number;
  /** Maps kept from an earlier frame. */
  cached: number;
  /** Scene renders whose shadow pass was skipped (the maps were already current). */
  skipped: number;
}

export const zeroShadowStats = (): ShadowPassStats => ({ lights: 0, updated: 0, cached: 0, skipped: 0 });

/** The last finished frame's numbers (ShadowPass copies them at the start of each frame). */
export const shadowPassStats: ShadowPassStats = zeroShadowStats();

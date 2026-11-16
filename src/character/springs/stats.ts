// What the spring windows and the per-character skip did (PERF7, SPEC §45.7): counters the runtimes bump during a
// frame and the totals of the last published frame (the perf HUD, the bench and the render probe read those).
// SoftTissueDriver publishes once per frame, after every character posed. Pure.

/** Running counters (since the last publish). */
export const springCounters = {
  /** New pose samples taken by every pose ring. */
  poses: 0,
  /** Characters whose spring window held its last offsets (progressive refinement still missing samples). */
  held: 0,
  /** Characters whose spring windows were frozen (the interaction tier). */
  frozen: 0,
  /** Characters posed in full / put back from the last full update (the dirty signature). */
  posed: 0,
  skipped: 0,
  /** Characters updated off the exact path (a spring mode other than 'exact', or skipped). */
  inexact: 0,
};

/** The last published frame. */
export const springFrameStats = { poses: 0, held: 0, frozen: 0, posed: 0, skipped: 0, inexact: 0 };

export function publishSpringFrame(): void {
  Object.assign(springFrameStats, springCounters);
  springCounters.poses = 0;
  springCounters.held = 0;
  springCounters.frozen = 0;
  springCounters.posed = 0;
  springCounters.skipped = 0;
  springCounters.inexact = 0;
}

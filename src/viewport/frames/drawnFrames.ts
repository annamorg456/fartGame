// Frames the editor really drew (PERF5): with the demand frame loop an idle editor draws nothing, so the HUD's
// average fps (frame times of drawn frames) says nothing about it. This counts drawn frames per wall-clock second.
// React-free.

const WINDOW_MS = 1000;
const times: number[] = [];
let total = 0;

export const drawnFrames = {
  /** True during the first frame after the demand loop stopped (its dt and frame time measure the pause). */
  newBurst: false,
  /** One drawn frame at `now` (ms). */
  count(now: number): void {
    times.push(now);
    total++;
    while (times.length > 0 && now - times[0]! > WINDOW_MS) times.shift();
  },
  /** Frames drawn during the last second before `now`. */
  perSecond(now: number = performance.now()): number {
    let n = 0;
    for (let i = times.length - 1; i >= 0 && now - times[i]! <= WINDOW_MS; i--) n++;
    return n;
  },
  /** Frames drawn since load. */
  get total(): number {
    return total;
  },
};

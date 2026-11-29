// The stairs in free roam on the lean runtime (W1, docs/work/W1-upstairs.md): nobody walks them. Near the foot of the
// stairs, facing them, the prompt says "E Go upstairs"; E fades the view out, puts him at the top on the landing facing
// into it, and fades back in. At the top, "E Go downstairs" does the reverse. Which end and where he lands:
// core/stairs.ts and data/upstairs.ts; here the fade and the hand-over. No React.
import { type StairEnd, stairEndAt } from '../core/stairs.ts';
import { STAIRS } from '../data/upstairs.ts';
import { fade } from './fade.ts';

const ENDS: readonly StairEnd[] = [STAIRS.bottom, STAIRS.top];
/** Each half of the fade (ms). */
export const STAIR_FADE_MS = 320;

export class StairsTransit {
  /** True from the fade out to the end of the fade in (free roam holds him still). */
  busy = false;

  constructor(private readonly view: () => HTMLElement) {}

  /** The end of the stairs E would use from here, or null. */
  endAt(level: 0 | 1, p: { x: number; z: number; yaw: number }): StairEnd | null {
    return stairEndAt(ENDS, level, p);
  }

  /** Fades out, lets `arrive` put him on the other floor (it may wait for that floor to load), fades in. */
  async go(end: StairEnd, arrive: (to: StairEnd['to']) => void | Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await fade(this.view(), 1, STAIR_FADE_MS);
      try {
        await arrive(end.to);
        // A frame or two drawn behind the black (the new floor's first frame), then back in.
        await new Promise((r) => window.setTimeout(r, 60));
      } finally {
        // Back in whatever happened (a floor that failed to load leaves him where he was, never in the black).
        await fade(this.view(), 0, STAIR_FADE_MS);
      }
    } finally {
      this.busy = false;
    }
  }
}

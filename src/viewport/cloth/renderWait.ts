// How long a render waits for the cloth bakes (SPEC §49.2, follow-up #45; was a fixed 3 minutes, PERF10): a stall
// timeout. The deadline moves out by STALL_MS whenever the work progresses (a frame recorded or baked: the caller's
// progress mark changes), so a long document's two-minute bake never fails a render while it advances, and a bake
// that stops advancing fails it after STALL_MS. WAIT_CAP_MS bounds the whole wait (a recording that keeps restarting
// would otherwise keep "progressing" forever). Pure (time passed in).

/** No progress for this long (ms) stops the render. */
export const STALL_MS = 90_000;
/** The longest wait in any case (ms). */
export const WAIT_CAP_MS = 45 * 60_000;

export class StallTimer {
  private mark: number;
  private deadline: number;

  constructor(private readonly start: number, mark: number, private readonly stallMs = STALL_MS, private readonly capMs = WAIT_CAP_MS) {
    this.mark = mark;
    this.deadline = start + stallMs;
  }

  /** Feeds the current progress mark at `now`; true while the wait may go on. */
  update(mark: number, now: number): boolean {
    if (mark !== this.mark) {
      this.mark = mark;
      this.deadline = now + this.stallMs;
    }
    return now < this.deadline && now - this.start < this.capMs;
  }

  /** Why it ran out at `now`: no progress for the stall time, or the overall cap. */
  reason(now: number): 'stalled' | 'cap' {
    return now - this.start >= this.capMs ? 'cap' : 'stalled';
  }

  /** Milliseconds waited so far. */
  waited(now: number): number {
    return now - this.start;
  }
}

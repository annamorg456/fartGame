// Every number a per-frame solve reads, in a reusable buffer (PERF6, SPEC §45.6): when this frame's numbers equal the
// last solved frame's bit for bit, the solve would write the same output, so it can be skipped (a paused, settled
// character costs nothing). Exact, so renders may use it too. Pure: no three.js.

const ids = new WeakMap<object, number>();
let nextId = 1;

/** A stable number per object identity (block arrays, sources). */
export function identityOf(value: object | null | undefined): number {
  if (!value) return 0;
  let id = ids.get(value);
  if (id === undefined) {
    id = nextId++;
    ids.set(value, id);
  }
  return id;
}

/** Same value, -0 and +0 told apart (a sign can reach the output); NaN never equals (solve again). */
const same = (a: number, b: number): boolean => a === b && (a !== 0 || 1 / a === 1 / b);

export class InputSignature {
  private now = new Float64Array(256);
  private last = new Float64Array(256);
  private length = 0;
  private lastLength = -1;

  /** Starts this frame's numbers. */
  begin(): void {
    this.length = 0;
  }

  add(value: number): void {
    if (this.length === this.now.length) this.grow();
    this.now[this.length++] = value;
  }

  addAll(values: ArrayLike<number>, count = values.length): void {
    for (let i = 0; i < count; i++) this.add(values[i]!);
  }

  /** True when this frame's numbers equal the last committed ones. */
  unchanged(): boolean {
    if (this.length !== this.lastLength) return false;
    for (let i = 0; i < this.length; i++) if (!same(this.now[i]!, this.last[i]!)) return false;
    return true;
  }

  /** This frame was solved: its numbers become the reference. */
  commit(): void {
    const swap = this.last;
    this.last = this.now;
    this.now = swap.length >= this.last.length ? swap : new Float64Array(this.last.length);
    this.lastLength = this.length;
  }

  /** Forget the reference (the output was changed elsewhere): the next frame solves. */
  reset(): void {
    this.lastLength = -1;
  }

  private grow(): void {
    const grown = new Float64Array(this.now.length * 2);
    grown.set(this.now);
    this.now = grown;
  }
}

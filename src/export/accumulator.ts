// Sample accumulation (SPEC §27, B15): averages the RGBA bytes of several renders of one output frame (jittered
// anti-aliasing now, sub-frame motion blur in R1). Deterministic: the same samples in the same order give the same
// bytes. Pure, unit-tested in frameTimes.test.ts.

export class Accumulator {
  private readonly sum: Float32Array;
  private count = 0;

  constructor(readonly width: number, readonly height: number) {
    this.sum = new Float32Array(width * height * 4);
  }

  get samples(): number {
    return this.count;
  }

  /** Adds one sample (RGBA bytes, `width` × `height`). */
  add(pixels: ArrayLike<number>): void {
    if (pixels.length !== this.sum.length) throw new Error(`Sample size ${pixels.length} does not match ${this.sum.length}`);
    const sum = this.sum;
    for (let i = 0; i < sum.length; i++) sum[i] = (sum[i] ?? 0) + (pixels[i] ?? 0);
    this.count++;
  }

  /** R1: starts the next frame (keeps the buffer: video frames reuse one accumulator). */
  reset(): void {
    this.sum.fill(0);
    this.count = 0;
  }

  /** The average of every sample so far, rounded to bytes. */
  result(out: Uint8ClampedArray = new Uint8ClampedArray(this.sum.length)): Uint8ClampedArray {
    const n = Math.max(1, this.count);
    const sum = this.sum;
    for (let i = 0; i < sum.length; i++) out[i] = Math.round((sum[i] ?? 0) / n);
    return out;
  }
}

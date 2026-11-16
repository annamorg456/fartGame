// PERF4 (SPEC §45.4): what one mesh's SMOOTH1 passes read, compared with the last run, so a character that did not
// change keeps its subdivision textures. Everything the deform shader reads per character lives in a handful of
// arrays: the bone texture (bones plus the FLESH1, FLESH2 and CLIP2 tail), the morph influences, the world and bind
// matrices, and the level, blend and geometry versions. The bone matrices of a still character jitter by a float ulp
// from frame to frame (recomposed every frame), so values compare within a tolerance (PERF2's 5e-4: half a millimetre)
// against the inputs of the last run, not of the last frame: slow drift adds up and runs the passes again. Pure.

/** Largest difference treated as unchanged (matrix elements, metres, morph weights). */
export const PASS_INPUT_TOLERANCE = 5e-4;

/** The inputs of one mesh's last pass run. */
export class PassInputs {
  private values = new Float64Array(0);
  private length = -1;

  /**
   * True when the concatenated `parts` differ from the stored ones by more than `tolerance` anywhere (always on the
   * first call, after `reset` or when the length changes); then the new values are stored. Unchanged calls keep the
   * stored values. NaN counts as changed.
   */
  changed(parts: readonly ArrayLike<number>[], tolerance = PASS_INPUT_TOLERANCE): boolean {
    let total = 0;
    for (const part of parts) total += part.length;
    let changed = total !== this.length;
    if (!changed) {
      let o = 0;
      for (const part of parts) {
        for (let i = 0; i < part.length && !changed; i++, o++) changed = !(Math.abs(part[i]! - this.values[o]!) <= tolerance);
        if (changed) break;
      }
    }
    if (!changed) return false;
    if (this.values.length < total) this.values = new Float64Array(Math.max(total, this.values.length * 2));
    let o = 0;
    for (const part of parts) for (let i = 0; i < part.length; i++, o++) this.values[o] = part[i]!;
    this.length = total;
    return true;
  }

  /** Forgets the last inputs (the next call reports a change). */
  reset(): void {
    this.length = -1;
  }
}

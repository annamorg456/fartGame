import { describe, expect, it } from 'vitest';
import { anyHidden, cellSlots, compactTriangles, hiddenSlots, sameFlags } from './compact.ts';
import { PASS_INPUT_TOLERANCE, PassInputs } from './passInputs.ts';

describe('compact smooth-level index (PERF4)', () => {
  // 6 vertices: cells 0 0 3 3 5 5 (with float noise from interpolation).
  const cells = [0, 0.0000001, 3, 2.9999999, 5, 5];
  const slots = cellSlots(cells);

  it('groups vertices by distinct cell', () => {
    expect(Array.from(slots.cells)).toEqual([0, 3, 5]);
    expect(Array.from(slots.slot)).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('drops only triangles whose three vertices are hidden, in the original order', () => {
    const hidden = hiddenSlots(slots, (cell) => cell === 3 || cell === 5);
    expect(Array.from(hidden)).toEqual([0, 1, 1]);
    expect(anyHidden(hidden)).toBe(true);
    // t0: all in cell 3 and 5 (hidden) → out; t1: one vertex in cell 0 → stays (it still drew); t2: hidden → out.
    const index = [2, 3, 4, 0, 2, 3, 4, 5, 3, 1, 0, 2];
    expect(Array.from(compactTriangles(index, slots.slot, hidden))).toEqual([0, 2, 3, 1, 0, 2]);
  });

  it('keeps everything when nothing is hidden and compares flag sets', () => {
    const none = hiddenSlots(slots, () => false);
    expect(anyHidden(none)).toBe(false);
    const index = [0, 1, 2, 3, 4, 5];
    expect(Array.from(compactTriangles(index, slots.slot, none))).toEqual(index);
    expect(sameFlags(null, none)).toBe(false);
    expect(sameFlags(Uint8Array.from([0, 0, 0]), none)).toBe(true);
    expect(sameFlags(Uint8Array.from([0, 1, 0]), none)).toBe(false);
  });
});

describe('SMOOTH1 pass inputs (PERF4)', () => {
  it('reports a change on the first call, past the tolerance, on a new length and after a reset', () => {
    const inputs = new PassInputs();
    const bones = new Float32Array([1, 2, 3, 4]);
    const morphs = [0.5, 0];
    expect(inputs.changed([bones, morphs])).toBe(true);
    expect(inputs.changed([bones, morphs])).toBe(false);
    bones[2] = 3.0000002; // a float ulp of jitter: unchanged
    expect(inputs.changed([bones, morphs])).toBe(false);
    bones[2] = 3 + PASS_INPUT_TOLERANCE * 2;
    expect(inputs.changed([bones, morphs])).toBe(true);
    expect(inputs.changed([bones, [0.5]])).toBe(true); // a different length
    inputs.reset();
    expect(inputs.changed([bones, [0.5]])).toBe(true);
    expect(inputs.changed([[Number.NaN]])).toBe(true);
    expect(inputs.changed([[Number.NaN]])).toBe(true); // NaN never equals: never skipped
  });

  it('compares with the last run, so slow drift adds up', () => {
    const inputs = new PassInputs();
    const value = [0];
    expect(inputs.changed([value])).toBe(true);
    let runs = 0;
    for (let frame = 1; frame <= 10; frame++) {
      value[0] = frame * PASS_INPUT_TOLERANCE * 0.4;
      if (inputs.changed([value])) runs++;
    }
    expect(runs).toBe(3); // at 1.2, 2.4 and 3.6 tolerances of drift
  });
});

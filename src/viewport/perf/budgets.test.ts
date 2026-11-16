import { describe, expect, it } from 'vitest';
import {
  type BudgetFile, checkScene, emptyCounters, loosened, maxInto, parseBudgetFile, proposeBudget, tightenOnly,
} from './budgets.ts';

const file = (scenes: BudgetFile['scenes']): BudgetFile => ({ version: 1, viewport: { width: 1272, height: 749 }, pinned: 0, scenes });

describe('perf gate budgets (PERF13)', () => {
  it('keeps the per-frame maxima', () => {
    const acc = emptyCounters();
    maxInto(acc, { ...emptyCounters(), draws: 140, shadowRenders: 2, triangles: 600_000 });
    maxInto(acc, { ...emptyCounters(), draws: 120, shadowRenders: 0, triangles: 700_000, programs: 118 });
    expect(acc).toMatchObject({ draws: 140, shadowRenders: 2, triangles: 700_000, programs: 118 });
  });

  it('passes at the budget and fails above it or when unmeasured', () => {
    const checks = checkScene('duo', { draws: 150, idleFrames: 1, gpuMb: null }, { draws: 150, idleFrames: 0, gpuMb: 900, programs: 130 });
    expect(checks.map((c) => [c.metric, c.pass])).toEqual([
      ['draws', true], ['programs', false], ['idleFrames', false], ['gpuMb', false],
    ]);
    expect(checks.find((c) => c.metric === 'programs')?.measured).toBeNull();
  });

  it('proposes exact counts and padded sizes', () => {
    expect(proposeBudget({ draws: 143, triangles: 221_741, shadowRenders: 0, sceneRenders: 1, idleFrames: 0, gpuMb: 815.4, programs: null }, 0.1))
      .toEqual({ draws: 160, triangles: 243_920, shadowRenders: 0, sceneRenders: 1, idleFrames: 0, gpuMb: 897 });
  });

  it('only tightens', () => {
    expect(tightenOnly({ draws: 150, sceneRenders: 1 }, { draws: 170, sceneRenders: 0, programs: 120 }))
      .toEqual({ draws: 150, sceneRenders: 0, programs: 120 });
    expect(loosened(file({ duo: { draws: 150, idleFrames: 0 } }), file({ duo: { draws: 140, idleFrames: 0 } }))).toEqual([]);
    expect(loosened(file({ duo: { draws: 150, idleFrames: 0 } }), file({ duo: { draws: 160 } })))
      .toEqual(['duo.draws 150 → 160', 'duo.idleFrames 0 → removed']);
  });

  it('validates the file', () => {
    expect(parseBudgetFile(file({ duo: { draws: 1 } })).scenes.duo?.draws).toBe(1);
    expect(() => parseBudgetFile(file({ duo: { fps: 30 } as never }))).toThrow(/unknown metric fps/);
    expect(() => parseBudgetFile({ ...file({ duo: {} }), version: 2 })).toThrow(/version/);
    expect(() => parseBudgetFile(file({}))).toThrow(/no scenes/);
  });
});

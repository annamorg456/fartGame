import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS } from '../export/quality.ts';
import { type ProbeCheck, probeAndRepair, probeMismatches, RenderProbeError } from './probe.ts';
import { renderProfile } from './render.ts';

const profile = renderProfile(QUALITY_PRESETS.high);

function check(field: string, state: { value: number }, opts: { stuck?: boolean; expected?: number } = {}): ProbeCheck<number> {
  return {
    field,
    read: () => state.value,
    expected: () => opts.expected ?? 1,
    repair: () => {
      if (!opts.stuck) state.value = opts.expected ?? 1;
    },
  };
}

describe('render probe (PERF1)', () => {
  it('passes when the applied state matches, skipping checks with nothing to compare', () => {
    const ok = { value: 1 };
    const skipped: ProbeCheck<number> = { field: 'skip', read: () => 7, expected: () => undefined, repair: () => undefined };
    expect(probeMismatches([check('pixelRatio', ok), skipped], profile)).toEqual([]);
    expect(probeAndRepair([check('pixelRatio', ok), skipped], profile)).toEqual({ repaired: [] });
  });

  it('repairs a mismatch once and reports the field', () => {
    const dpr = { value: 0.6 };
    const report = probeAndRepair([check('pixelRatio', dpr)], profile);
    expect(report.repaired).toEqual(['pixelRatio']);
    expect(dpr.value).toBe(1);
  });

  it('stops with an error naming the field when the repair does not hold', () => {
    const ao = { value: 0 };
    const fine = { value: 1 };
    let error: unknown = null;
    try {
      probeAndRepair([check('pixelRatio', fine), check('ao', ao, { stuck: true })], profile);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RenderProbeError);
    expect((error as RenderProbeError).mismatches.map((m) => m.field)).toEqual(['ao']);
    expect((error as Error).message).toContain('ao');
  });
});

import { describe, expect, it } from 'vitest';
import { outputPixelRatio } from '../quality/profile.ts';
import { currentReadiness, readinessOf, registerReadiness, RenderNotReadyError } from './readiness.ts';

describe('render readiness (PERF10)', () => {
  it('is ready only with no load in flight and every check passing', () => {
    expect(readinessOf(0, [null, null])).toEqual({ ready: true, waiting: [], failed: [] });
    expect(readinessOf(2, [])).toMatchObject({ ready: false, waiting: ['2 assets loading'] });
    expect(readinessOf(0, [{ wait: 'smoothing 1 character mesh' }])).toMatchObject({ ready: false, failed: [] });
    expect(readinessOf(0, [{ fail: 'broken' }, null])).toMatchObject({ ready: false, waiting: [], failed: ['broken'] });
  });

  it('reads the registered checks until they are removed', () => {
    let state: { wait: string } | null = { wait: 'baking' };
    const remove = registerReadiness({ id: 'test', state: () => state });
    expect(currentReadiness().waiting).toContain('baking');
    state = null;
    expect(currentReadiness().ready).toBe(true);
    state = { wait: 'again' };
    remove();
    expect(currentReadiness().ready).toBe(true);
  });

  it('stops with a message instead of rendering at lower quality', () => {
    const timeout = new RenderNotReadyError(['1 asset loading'], 60_000);
    expect(timeout.message).toMatch(/Render stopped: still not ready after 60 s \(1 asset loading\)/);
    expect(new RenderNotReadyError(['broken'], null).message).toBe('Render stopped: broken. Nothing was rendered at lower quality.');
  });
});

describe('output pixel ratio (PERF10)', () => {
  it('uses the device ratio capped at 2, whatever the adaptive state', () => {
    expect(outputPixelRatio(1)).toBe(1);
    expect(outputPixelRatio(1.5)).toBe(1.5);
    expect(outputPixelRatio(3)).toBe(2);
    expect(outputPixelRatio(0)).toBe(1);
    expect(outputPixelRatio(Number.NaN)).toBe(1);
  });
});

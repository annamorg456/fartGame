import { describe, expect, it } from 'vitest';
import { RollingTable } from './frameStats.ts';
import { GpuTimer, OTHER, type TimerGl } from './gpuTimer.ts';
import { keepWorst, type LongFrame } from './loaf.ts';

const TIME_ELAPSED = 0x88bf;
const DISJOINT = 0x8fbb;

/** A fake WebGL2 context: every query lasts `ns` and is available after `delay` polls. */
function fakeGl(ns: number, opts: { ext?: boolean; disjoint?: boolean } = {}) {
  let next = 1;
  let active: number | null = null;
  const calls: string[] = [];
  const gl: TimerGl & { calls: string[] } = {
    calls,
    QUERY_RESULT: 1,
    QUERY_RESULT_AVAILABLE: 2,
    createQuery: () => { calls.push('create'); return { id: next++ } as unknown as WebGLQuery; },
    deleteQuery: () => { calls.push('delete'); },
    beginQuery: (_t, q) => {
      if (active !== null) throw new Error('nested query');
      active = (q as unknown as { id: number }).id;
      calls.push('begin');
    },
    endQuery: () => {
      if (active === null) throw new Error('no active query');
      active = null;
      calls.push('end');
    },
    getQueryParameter: (_q, pname) => (pname === 2 ? true : ns),
    getParameter: (pname) => (pname === DISJOINT ? opts.disjoint === true : 0),
    getExtension: (name) => (opts.ext === false || name !== 'EXT_disjoint_timer_query_webgl2' ? null : { TIME_ELAPSED_EXT: TIME_ELAPSED, GPU_DISJOINT_EXT: DISJOINT }),
  };
  return gl;
}

describe('GPU timer (PERF1)', () => {
  it('issues no GL calls when not started or when the extension is missing', () => {
    const idle = new GpuTimer();
    idle.beginFrame();
    idle.push('main');
    idle.pop();
    idle.endFrame();
    expect(idle.timing).toBe(false);
    const gl = fakeGl(1e6, { ext: false });
    const missing = new GpuTimer();
    expect(missing.start(gl)).toBe(false);
    missing.beginFrame();
    missing.push('main');
    missing.pop();
    missing.endFrame();
    expect(gl.calls).toEqual([]);
    expect(missing.available).toBe(false);
  });

  it('never nests queries and gives each segment its exclusive time', () => {
    const gl = fakeGl(2e6); // every query piece: 2 ms
    const timer = new GpuTimer();
    timer.segmentsWanted = true;
    expect(timer.start(gl)).toBe(true);
    // Frame 1 (odd): segmented. other | main | shadow | shadow Lamp | main | other (2 ms per piece)
    timer.beginFrame();
    timer.push('main');
    timer.push('shadow');
    timer.relabel('shadow Lamp');
    timer.pop();
    timer.pop();
    timer.endFrame();
    // Frame 2 (even): one whole-frame query; polling frame 1 happens at the next begin.
    timer.beginFrame();
    timer.push('ignored on whole frames');
    timer.pop();
    timer.endFrame();
    timer.beginFrame();
    timer.endFrame();
    const { frameMs, rows } = timer.table();
    expect(frameMs).toBeCloseTo(2);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.ms]));
    expect(byLabel.main).toBeCloseTo(4);
    expect(byLabel.shadow).toBeCloseTo(2);
    expect(byLabel['shadow Lamp']).toBeCloseTo(2);
    expect(byLabel[OTHER]).toBeCloseTo(4); // before and after main
    expect(rows.find((r) => r.label === 'ignored on whole frames')).toBeUndefined();
  });

  it('drops a disjoint batch', () => {
    const gl = fakeGl(1e6, { disjoint: true });
    const timer = new GpuTimer();
    timer.segmentsWanted = true;
    timer.start(gl);
    timer.beginFrame();
    timer.endFrame();
    timer.beginFrame();
    timer.endFrame();
    expect(timer.dropped).toBe(1);
    expect(timer.table().rows).toEqual([]);
  });
});

describe('perf tables and long frames (PERF1)', () => {
  it('averages per label over frames, a missing label counting 0', () => {
    const table = new RollingTable(3);
    table.push(new Map([['a', 4], ['b', 2]]));
    table.push(new Map([['a', 2]]));
    expect(table.rows()).toEqual([{ label: 'a', ms: 3 }, { label: 'b', ms: 1 }]);
    expect(table.total()).toBe(4);
  });

  it('keeps the longest frames, longest first', () => {
    const list: LongFrame[] = [];
    for (const d of [60, 200, 80, 120]) keepWorst(list, { start: 0, duration: d, blocking: 0, scripts: [] }, 3);
    expect(list.map((f) => f.duration)).toEqual([200, 120, 80]);
  });
});

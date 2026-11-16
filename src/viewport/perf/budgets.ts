// The performance gate's budgets (PERF13, SPEC §45.13). `npm run perf:gate` (tools/perfGate.ts) measures deterministic
// counters per benchmark scene on SwiftShader (the per-frame maxima over a few held frames, frames drawn while idle,
// programs added by a tier and rung cycle, the GPU memory estimate) and compares them with docs/perf/budgets.json.
// Every budget is a maximum. Budgets only tighten: `tightenOnly` never raises a value and `loosened` lists any entry a
// new file would raise (the gate refuses to write those). Pure: shared by the page (perfStats.ts) and the gate tool.

/** Counters read once per drawn frame by the perf probe (DevHud.tsx); the gate keeps their per-frame maxima. */
export const FRAME_COUNTERS = ['draws', 'triangles', 'mainTriangles', 'shadowTriangles', 'shadowRenders', 'sceneRenders', 'programs'] as const;
export type FrameCounter = (typeof FRAME_COUNTERS)[number];
export type CounterSample = Record<FrameCounter, number>;

/** Everything the gate checks per scene: the frame counters plus the idle, recompile and memory readings. */
export const GATE_METRICS = [...FRAME_COUNTERS, 'idleFrames', 'cyclePrograms', 'gpuMb'] as const;
export type GateMetric = (typeof GATE_METRICS)[number];
export type SceneBudget = Partial<Record<GateMetric, number>>;
export type SceneMeasure = Partial<Record<GateMetric, number | null>>;

/** Exact metrics: a budget equals the measured value (no headroom); a frame drawn while idle is always a failure. */
const EXACT: ReadonlySet<GateMetric> = new Set<GateMetric>(['shadowRenders', 'sceneRenders', 'idleFrames', 'cyclePrograms']);

export interface BudgetFile {
  version: 1;
  /** How the budgets were measured (the gate opens the scenes the same way). */
  viewport: { width: number; height: number };
  /** The pinned adaptive level (0: full editor quality; the cost controller stays off). */
  pinned: number;
  /** Per benchmark scene (src/document/benchScenes.ts). */
  scenes: Record<string, SceneBudget>;
  /** Free text: when and how the values were set, and every later tightening. */
  notes?: string[];
}

export interface BudgetCheck {
  scene: string;
  metric: GateMetric;
  /** Null when the page could not measure it (a failure). */
  measured: number | null;
  budget: number;
  pass: boolean;
}

export function emptyCounters(): CounterSample {
  return { draws: 0, triangles: 0, mainTriangles: 0, shadowTriangles: 0, shadowRenders: 0, sceneRenders: 0, programs: 0 };
}

/** Raises every counter of `into` to at least the sample's value (in place). */
export function maxInto(into: CounterSample, sample: Readonly<CounterSample>): CounterSample {
  for (const key of FRAME_COUNTERS) into[key] = Math.max(into[key], sample[key]);
  return into;
}

function isMetric(key: string): key is GateMetric {
  return (GATE_METRICS as readonly string[]).includes(key);
}

/** Checks one scene: every metric with a budget, in GATE_METRICS order. A metric the page did not measure fails. */
export function checkScene(scene: string, measured: SceneMeasure, budget: SceneBudget): BudgetCheck[] {
  const out: BudgetCheck[] = [];
  for (const metric of GATE_METRICS) {
    const limit = budget[metric];
    if (limit === undefined) continue;
    const value = measured[metric];
    const known = value !== undefined && value !== null && Number.isFinite(value);
    out.push({ scene, metric, measured: known ? value : null, budget: limit, pass: known && value <= limit });
  }
  return out;
}

/** A first budget from a measurement: exact metrics as measured, sizes with `headroom` (0.1 = +10 %), rounded up. */
export function proposeBudget(measured: SceneMeasure, headroom: number): SceneBudget {
  const out: SceneBudget = {};
  for (const metric of GATE_METRICS) {
    const value = measured[metric];
    if (value === undefined || value === null || !Number.isFinite(value)) continue;
    if (EXACT.has(metric)) out[metric] = Math.ceil(value);
    else if (metric === 'gpuMb') out[metric] = Math.ceil(value * (1 + headroom));
    else out[metric] = Math.ceil((value * (1 + headroom)) / 10) * 10;
  }
  return out;
}

/** Merges a proposal into an existing budget without raising anything: per metric the smaller value; new metrics join. */
export function tightenOnly(previous: SceneBudget | undefined, proposed: SceneBudget): SceneBudget {
  const out: SceneBudget = { ...previous };
  for (const metric of GATE_METRICS) {
    const next = proposed[metric];
    if (next === undefined) continue;
    const before = out[metric];
    out[metric] = before === undefined ? next : Math.min(before, next);
  }
  return out;
}

/** The entries `next` raises or drops compared with `previous` ("scene.metric before → after"); empty when it only tightens. */
export function loosened(previous: BudgetFile, next: BudgetFile): string[] {
  const out: string[] = [];
  for (const [scene, budget] of Object.entries(previous.scenes)) {
    const after = next.scenes[scene];
    for (const metric of GATE_METRICS) {
      const before = budget[metric];
      if (before === undefined) continue;
      const value = after?.[metric];
      if (value === undefined) out.push(`${scene}.${metric} ${before} → removed`);
      else if (value > before) out.push(`${scene}.${metric} ${before} → ${value}`);
    }
  }
  return out;
}

/** Parses and checks docs/perf/budgets.json (throws with the first problem). */
export function parseBudgetFile(input: unknown): BudgetFile {
  const fail = (why: string): never => {
    throw new Error(`budgets.json: ${why}`);
  };
  if (typeof input !== 'object' || input === null) return fail('not an object');
  const file = input as Partial<BudgetFile>;
  if (file.version !== 1) fail('version must be 1');
  const viewport = file.viewport;
  if (!viewport || !(viewport.width > 0) || !(viewport.height > 0)) fail('viewport needs a width and a height');
  if (typeof file.pinned !== 'number' || !Number.isInteger(file.pinned) || file.pinned < 0) fail('pinned must be a level ≥ 0');
  if (typeof file.scenes !== 'object' || file.scenes === null || Object.keys(file.scenes).length === 0) fail('no scenes');
  for (const [scene, budget] of Object.entries(file.scenes ?? {})) {
    for (const [key, value] of Object.entries(budget)) {
      if (!isMetric(key)) fail(`${scene}: unknown metric ${key}`);
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(`${scene}.${key} must be a number ≥ 0`);
    }
  }
  return file as BudgetFile;
}

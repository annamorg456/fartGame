// The render probe (PERF1, SPEC §45.1): before each drawn render step, checks that the renderer and the scene really
// have the render profile's state. A mismatch is repaired once and checked again; a second mismatch stops the render
// with a note naming the field, so no frame is ever written with a known editor leak. The viewport registers the
// checks (src/viewport/offline/renderProbes.ts); this file is the pure policy. React-free.
import type { RenderProfile } from './render.ts';

export interface ProbeCheck<T = unknown> {
  /** The profile field (or session invariant) the check guards; named in the note when it fails. */
  field: string;
  /** The applied value now. */
  read(): T;
  /** The value the profile requires (undefined = nothing to check right now, e.g. the pass is not mounted). */
  expected(profile: RenderProfile): T | undefined;
  /** Makes the applied state match the profile. */
  repair(profile: RenderProfile): void;
  /** Defaults to Object.is. */
  equals?(a: T, b: T): boolean;
}

export interface ProbeMismatch {
  field: string;
  actual: unknown;
  expected: unknown;
}

/** A render stopped by the probe: the field still differs after one repair. */
export class RenderProbeError extends Error {
  constructor(readonly mismatches: readonly ProbeMismatch[]) {
    super(`Render stopped: the editor state leaked into the render (${mismatches.map(describeMismatch).join('; ')}).`);
    this.name = 'RenderProbeError';
  }
}

export function describeMismatch(m: ProbeMismatch): string {
  return `${m.field} is ${JSON.stringify(m.actual)}, the render profile needs ${JSON.stringify(m.expected)}`;
}

/** Pure: every check whose applied value differs from the profile's. */
export function probeMismatches(checks: readonly ProbeCheck[], profile: RenderProfile): ProbeMismatch[] {
  const out: ProbeMismatch[] = [];
  for (const check of checks) {
    const expected = check.expected(profile);
    if (expected === undefined) continue;
    const actual = check.read();
    const same = check.equals ? check.equals(actual, expected) : Object.is(actual, expected);
    if (!same) out.push({ field: check.field, actual, expected });
  }
  return out;
}

export interface ProbeReport {
  /** Fields that differed and were repaired (the step then drew correctly). */
  repaired: string[];
}

/** Probe, repair once, probe again; throws RenderProbeError when anything still differs. */
export function probeAndRepair(checks: readonly ProbeCheck[], profile: RenderProfile): ProbeReport {
  const first = probeMismatches(checks, profile);
  if (first.length === 0) return { repaired: [] };
  const byField = new Map(checks.map((c) => [c.field, c]));
  for (const m of first) byField.get(m.field)?.repair(profile);
  const second = probeMismatches(checks.filter((c) => first.some((m) => m.field === c.field)), profile);
  if (second.length > 0) throw new RenderProbeError(second);
  return { repaired: first.map((m) => m.field) };
}

const registry = new Set<ProbeCheck>();

/** Registers a check for every render step; returns the unregister function. */
export function registerProbe<T>(check: ProbeCheck<T>): () => void {
  registry.add(check as ProbeCheck);
  return () => registry.delete(check as ProbeCheck);
}

/** The registered checks (render host). */
export function renderProbes(): readonly ProbeCheck[] {
  return [...registry];
}

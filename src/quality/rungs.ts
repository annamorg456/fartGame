// The adaptive controller's rungs (PERF9, SPEC §45.9): each rung is one editor-only reduction of the profile that the
// cost controller (controller.ts) engages when frames run over the target and releases when there is headroom. A rung
// says which bottleneck it relieves (GPU or CPU work), so a CPU-bound frame never loses visual quality for nothing.
// Rungs only change uniforms, enabled flags, sizes and budgets, never shader programs: AO and the skin blur are
// disabled passes, DOF is muted (mounted), shadows drop through the stable allocation (shadow intensity 0), the render
// scale resizes the targets. The built-in ladder follows the research order (docs/perf/PERF_RESEARCH.md §2: the
// least visible loss per millisecond first, resolution last). Later batches add theirs with registerRung(). The
// pinned level n (benchmarks, parity) is the first n rungs in registry order. Pure, React-free.
import type { QualityProfile } from './profile.ts';

export type Bottleneck = 'gpu' | 'cpu';

export interface QualityRung {
  /** Stable id (the store keeps engaged ids). */
  id: string;
  /** What the rung drops (perf HUD, settings dialog). */
  label: string;
  /** The work it relieves: GPU rungs only when the GPU is the bottleneck, CPU rungs when the CPU is. */
  relieves: Bottleneck;
  /** Expected share of the bottleneck's frame cost it saves (0..1), until the controller measured it. */
  estimate: number;
  /** The profile with the rung applied (only uniform-level fields; never a program change). */
  apply(profile: QualityProfile): QualityProfile;
}

/** PERF9: the subdivision budgets of the detail rungs (B18's ladder values). */
export const DETAIL_BUDGET_1 = 650_000;
export const DETAIL_BUDGET_2 = 300_000;

/** ANIME5: the edge detection's resolution scale under the rung "Edges at lower resolution". */
export const EDGE_RUNG_SCALE = 0.5;

/** A render scale times a factor, rounded to 1/1000 (0.75 × 0.8 is exactly B18's 0.6). */
const scaled = (scale: number, factor: number): number => Math.round(scale * factor * 1000) / 1000;

const BUILT_IN: readonly QualityRung[] = [
  {
    id: 'detail-650k', label: 'detail 650k', relieves: 'gpu', estimate: 0.15,
    apply: (p) => ({ ...p, subdivBudget: Math.min(p.subdivBudget, DETAIL_BUDGET_1) }),
  },
  {
    id: 'ao-skin', label: 'AO and skin blur off', relieves: 'gpu', estimate: 0.15,
    apply: (p) => ({ ...p, ao: false, subsurface: 0 }),
  },
  {
    id: 'shadows-1024', label: '1024² shadows, no lamp shadow, 2 maps', relieves: 'gpu', estimate: 0.2,
    apply: (p) => ({
      ...p, sunShadowMap: 1024, keyShadowMap: Math.min(p.keyShadowMap, 1024), lampShadow: false, shadowBudget: Math.min(p.shadowBudget, 2),
    }),
  },
  {
    id: 'detail-300k', label: 'detail 300k, DOF muted', relieves: 'gpu', estimate: 0.15,
    apply: (p) => ({ ...p, subdivBudget: Math.min(p.subdivBudget, DETAIL_BUDGET_2), dofMuted: true }),
  },
  {
    id: 'scale-075', label: 'scale 0.75', relieves: 'gpu', estimate: 0.2,
    apply: (p) => ({ ...p, renderScale: scaled(p.renderScale, 0.75) }),
  },
  {
    id: 'scale-06', label: 'scale 0.6, 1 shadow map', relieves: 'gpu', estimate: 0.15,
    apply: (p) => ({ ...p, renderScale: scaled(p.renderScale, 0.8), shadowBudget: Math.min(p.shadowBudget, 1) }),
  },
  {
    id: 'springs-held', label: 'secondary motion held', relieves: 'cpu', estimate: 0.2,
    apply: (p) => (p.springs === 'exact' ? p : { ...p, springs: 'frozen' }),
  },
  {
    // ANIME4 (SPEC §46.5, §45.9): props, furniture and blankets drop their hull outlines (Anime only; hulls are hidden,
    // never recompiled). Last in the ladder, so the pinned levels of the earlier rungs keep their meaning.
    id: 'outlines-characters', label: 'Outlines on characters only', relieves: 'gpu', estimate: 0.1,
    apply: (p) => (p.style !== 'anime' || p.animeOutlines !== 'all' ? p : { ...p, animeOutlines: 'characters' }),
  },
  {
    // ANIME5 (SPEC §46.5, §45.9): the anime edge lines are detected at half resolution (a target size; Anime only).
    id: 'edges-low', label: 'Edges at lower resolution', relieves: 'gpu', estimate: 0.06,
    apply: (p) => (p.style !== 'anime' ? p : { ...p, animeEdgeScale: Math.min(p.animeEdgeScale, EDGE_RUNG_SCALE) }),
  },
];

const rungs: QualityRung[] = [...BUILT_IN];

/** Every rung in ladder order. */
export function qualityRungs(): readonly QualityRung[] {
  return rungs;
}

/** The rung with an id, if registered. */
export function rungById(id: string): QualityRung | undefined {
  return rungs.find((r) => r.id === id);
}

/**
 * Adds a rung (later batches). `before` puts it ahead of a registered rung (its place in the pinned ladder), else it
 * goes last. Registering an id again replaces the rung in place.
 */
export function registerRung(rung: QualityRung, before?: string): void {
  const existing = rungs.findIndex((r) => r.id === rung.id);
  if (existing >= 0) {
    rungs[existing] = rung;
    return;
  }
  const at = before ? rungs.findIndex((r) => r.id === before) : -1;
  if (at >= 0) rungs.splice(at, 0, rung);
  else rungs.push(rung);
}

/** Tests: back to the built-in rungs. */
export function resetRungs(): void {
  rungs.length = 0;
  rungs.push(...BUILT_IN);
}

/** The pinned ladder: the first `level` rungs in registry order. */
export function ladderRungs(level: number): string[] {
  return rungs.slice(0, Math.max(0, Math.round(level))).map((r) => r.id);
}

/** Pure: the profile with the engaged rungs applied in registry order (unknown ids are ignored). */
export function applyRungs(profile: QualityProfile, engaged: readonly string[]): QualityProfile {
  if (engaged.length === 0) return profile;
  let out = profile;
  for (const rung of rungs) if (engaged.includes(rung.id)) out = rung.apply(out);
  return out;
}

/** HUD labels: 'full' then each rung's label (ADAPTIVE_STEPS[n] is what the pinned level n added last). */
export function rungLabels(): string[] {
  return ['full', ...rungs.map((r) => r.label)];
}

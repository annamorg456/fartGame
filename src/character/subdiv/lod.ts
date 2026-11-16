// Distance detail (SMOOTH1, SPEC §5.9): a character's subdivision level follows its height on screen (fraction of the
// view height). Level 1 from LEVEL1_AT, level 2 from LEVEL2_AT (close-ups). A new level blends in over GEOMORPH of
// its threshold (it starts on the coarser surface, so detail never pops) and is dropped only HYSTERESIS below its
// threshold, where the blend is already back at 0. A scene triangle budget drops the furthest characters one level.
// Renders use fixed levels (no geomorphing, no budget): Full, One level up or As editor. Pure.

export type DetailOverride = 'auto' | 'low' | 'high';
/** Render "Character detail" (SPEC §27): full = level 2, up = one above the editor (at least 1), editor = as the editor. */
export type RenderDetail = 'full' | 'up' | 'editor';
export type Level = 0 | 1 | 2;

export interface LodChoice {
  level: Level;
  /** Blend of `level` over the coarser one (1 = fully `level`). */
  morph: number;
}

export const LEVEL1_AT = 0.3;
export const LEVEL2_AT = 0.85;
export const GEOMORPH = 0.35;
export const HYSTERESIS = 0.15;
/** Scene-wide triangles of subdivided characters in the editor (about one at level 2 plus three at level 1). */
export const TRIANGLE_BUDGET = 1_300_000;

const THRESHOLDS = [0, LEVEL1_AT, LEVEL2_AT] as const;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Blend of level L at screen fraction f: 0 at its threshold, 1 at threshold × (1 + GEOMORPH). */
export function geomorph(level: Level, fraction: number): number {
  if (level === 0) return 1;
  const at = THRESHOLDS[level];
  return clamp01((fraction - at) / (at * GEOMORPH));
}

/** Editor rule with hysteresis: `previous` is the level shown last frame. */
export function editorLod(previous: Level, fraction: number): LodChoice {
  let level = previous;
  while (level < 2 && fraction >= THRESHOLDS[(level + 1) as Level]) level = (level + 1) as Level;
  while (level > 0 && fraction < THRESHOLDS[level] * (1 - HYSTERESIS)) level = (level - 1) as Level;
  return { level, morph: geomorph(level, fraction) };
}

/**
 * PERF4 (SPEC §45.4): the editor's thresholds in drawing-buffer pixels of character height (level 2 at the old 85 %
 * rule gave sub-pixel triangles; level 1 at 250 px already draws triangles of a few pixels).
 */
export const EDITOR_L1_PX = 250;
export const EDITOR_L2_PX = 1600;
const PX_THRESHOLDS = [0, EDITOR_L1_PX, EDITOR_L2_PX] as const;

/**
 * PERF4: the editor rule by on-screen pixels (`px` = character height in drawing-buffer pixels, 0 off screen) with
 * the same hysteresis and geomorphing as `editorLod`, never above `cap` (the profile's subdivMaxLevel).
 */
export function editorLodPx(previous: Level, px: number, cap: Level = 2): LodChoice {
  let level = Math.min(previous, cap) as Level;
  while (level < cap && px >= PX_THRESHOLDS[(level + 1) as Level]) level = (level + 1) as Level;
  while (level > 0 && px < PX_THRESHOLDS[level] * (1 - HYSTERESIS)) level = (level - 1) as Level;
  if (level === 0) return { level, morph: 1 };
  const at = PX_THRESHOLDS[level];
  return { level, morph: clamp01((px - at) / (at * GEOMORPH)) };
}

/** Deterministic level for renders (no hysteresis): the level whose blend would be past halfway. */
export function fixedLevel(fraction: number): Level {
  if (fraction >= LEVEL2_AT * (1 + GEOMORPH / 2)) return 2;
  if (fraction >= LEVEL1_AT * (1 + GEOMORPH / 2)) return 1;
  return 0;
}

/** The per-character Detail override (Low = the cage only, High = full detail at any distance). */
export function withOverride(choice: LodChoice, override: DetailOverride | undefined): LodChoice {
  if (override === 'low') return { level: 0, morph: 1 };
  if (override === 'high') return { level: 2, morph: 1 };
  return choice;
}

/** Renders and viewport Final: fixed levels by the render detail mode (morph always 1). */
export function renderLod(mode: RenderDetail, fraction: number, override: DetailOverride | undefined): LodChoice {
  if (mode === 'full') return { level: 2, morph: 1 };
  const editor = withOverride({ level: fixedLevel(fraction), morph: 1 }, override).level;
  if (mode === 'up') return { level: override === 'low' ? 0 : (Math.min(2, Math.max(1, editor + 1)) as Level), morph: 1 };
  return { level: editor, morph: 1 };
}

export interface BudgetItem {
  choice: LodChoice;
  /** Distance to the camera (the furthest drop first). */
  distance: number;
  /** Triangles at levels 0, 1, 2. */
  cost: readonly [number, number, number];
}

/** Drops the furthest characters one level (each at most once) until the total fits the budget. Mutates the choices. */
export function applyBudget(items: readonly BudgetItem[], budget = TRIANGLE_BUDGET): void {
  const total = (): number => items.reduce((sum, i) => sum + i.cost[i.choice.level], 0);
  const order = [...items].sort((a, b) => b.distance - a.distance);
  for (const item of order) {
    if (total() <= budget) return;
    if (item.choice.level === 0) continue;
    item.choice.level = (item.choice.level - 1) as Level;
    item.choice.morph = 1;
  }
}

/** The character's height as a fraction of the view height (perspective: vertical fov in degrees). */
export function screenFraction(heightM: number, distance: number, fovDeg: number, zoom = 1): number {
  const d = Math.max(0.05, distance);
  return (heightM * zoom) / (2 * d * Math.tan((fovDeg * Math.PI) / 360));
}

/** Render detail a quality preset defaults to (SPEC §27): High → Full, Standard → One level up, Draft → As editor. */
export function defaultRenderDetail(quality: 'draft' | 'standard' | 'high'): RenderDetail {
  return quality === 'high' ? 'full' : quality === 'standard' ? 'up' : 'editor';
}

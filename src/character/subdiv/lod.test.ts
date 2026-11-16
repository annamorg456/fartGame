import { describe, expect, it } from 'vitest';
import {
  applyBudget, type BudgetItem, EDITOR_L1_PX, EDITOR_L2_PX, editorLod, editorLodPx, fixedLevel, geomorph, GEOMORPH, HYSTERESIS,
  LEVEL1_AT, LEVEL2_AT, type Level, type LodChoice, renderLod,
  screenFraction, withOverride,
} from './lod.ts';

describe('subdivision distance detail (SMOOTH1)', () => {
  it('raises the level at the thresholds and drops it only below the hysteresis band', () => {
    let level: Level = 0;
    const walk = (f: number): Level => (level = editorLod(level, f).level);
    expect(walk(0.1)).toBe(0);
    expect(walk(LEVEL1_AT)).toBe(1);
    expect(walk(LEVEL1_AT * (1 - HYSTERESIS / 2))).toBe(1); // inside the band: stays
    expect(walk(LEVEL1_AT * (1 - HYSTERESIS * 1.1))).toBe(0);
    expect(walk(LEVEL2_AT + 0.01)).toBe(2); // a jump straight to a close-up
    expect(walk(LEVEL2_AT * (1 - HYSTERESIS / 2))).toBe(2);
    expect(walk(0.05)).toBe(0);
  });

  it('geomorphs from the coarser surface: 0 at the threshold, 1 past the band, never a jump on switches', () => {
    expect(geomorph(1, LEVEL1_AT)).toBe(0);
    expect(geomorph(1, LEVEL1_AT * (1 + GEOMORPH))).toBe(1);
    expect(geomorph(2, LEVEL2_AT * (1 + GEOMORPH / 2))).toBeCloseTo(0.5, 6);
    // Where hysteresis keeps a level above its threshold's lower band, the blend is already 0 (no pop when it drops).
    expect(editorLod(1, LEVEL1_AT * (1 - HYSTERESIS / 2)).morph).toBe(0);
  });

  it('applies the Detail override and the render modes', () => {
    expect(withOverride({ level: 2, morph: 0.4 }, 'low')).toEqual({ level: 0, morph: 1 });
    expect(withOverride({ level: 0, morph: 1 }, 'high')).toEqual({ level: 2, morph: 1 });
    expect(renderLod('full', 0.01, 'auto')).toEqual({ level: 2, morph: 1 });
    expect(renderLod('up', 0.01, 'auto')).toEqual({ level: 1, morph: 1 });
    expect(renderLod('up', 1.5, 'auto')).toEqual({ level: 2, morph: 1 });
    expect(renderLod('editor', 0.01, 'auto')).toEqual({ level: 0, morph: 1 });
    expect(renderLod('editor', 2, 'auto').level).toBe(fixedLevel(2));
  });

  it('drops the furthest characters one level when the budget is exceeded', () => {
    const cost = [30_000, 140_000, 520_000] as const;
    const items: BudgetItem[] = [5, 1, 3, 2].map((distance) => ({ choice: { level: 2, morph: 0.5 }, distance, cost }));
    applyBudget(items, 1_400_000);
    // 4 × 520k = 2.08M: the furthest (5 m) and the next (3 m) drop to level 1 → 2 × 520k + 2 × 140k = 1.32M.
    expect(items.map((i) => i.choice.level)).toEqual([1, 2, 1, 2]);
    expect(items[0]!.choice.morph).toBe(1);
  });

  it('measures the height on screen', () => {
    // A 1.7 m character 1.7 m away at a 90° vertical fov fills half the view.
    expect(screenFraction(1.7, 1.7, 90)).toBeCloseTo(0.5, 6);
  });

  it('PERF4: picks the editor level by on-screen pixels, capped by the profile', () => {
    let level: Level = 0;
    const walk = (px: number, cap: Level = 1): LodChoice => {
      const choice = editorLodPx(level, px, cap);
      level = choice.level;
      return choice;
    };
    expect(walk(EDITOR_L1_PX - 1).level).toBe(0);
    expect(walk(EDITOR_L1_PX)).toEqual({ level: 1, morph: 0 });
    expect(walk(EDITOR_L2_PX * 2)).toEqual({ level: 1, morph: 1 }); // a close-up stays at level 1 in Preview
    expect(walk(EDITOR_L2_PX * 2, 2).level).toBe(2);
    expect(walk(EDITOR_L2_PX * 2, 1).level).toBe(1); // the cap applies to a level shown before
    expect(walk(EDITOR_L1_PX * (1 - HYSTERESIS / 2)).level).toBe(1);
    expect(walk(0).level).toBe(0); // off screen
  });

  it('PERF4: keeps the render rules (fixed levels by the old fractions)', () => {
    expect([LEVEL1_AT, LEVEL2_AT, GEOMORPH, HYSTERESIS]).toEqual([0.3, 0.85, 0.35, 0.15]);
    expect([0.3, 0.36, 0.9, 1.0].map(fixedLevel)).toEqual([0, 1, 1, 2]);
    expect(renderLod('editor', 1.0, 'auto')).toEqual({ level: 2, morph: 1 });
    expect(renderLod('up', 0.36, 'auto')).toEqual({ level: 2, morph: 1 });
  });
});

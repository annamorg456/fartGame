// Viewport lighting state shared by the light rig, lamps, the room backdrop and the post stack: the resolved preset
// of the current room (or null for the studio light), the preset itself (lamp defaults for new lamps), and the shadow
// budget (LGT1, SPEC §34.2): which lights cast a shadow now and which are over the budget. Derived state only: the
// document stays the source of truth.
import { create } from 'zustand';
import type { Id } from '../../document/types.ts';
import type { LightingPreset } from '../../rooms/lighting/preset.ts';
import type { ResolvedLighting } from '../../rooms/lighting/resolve.ts';

export interface ViewportLightingState {
  resolved: ResolvedLighting | null;
  preset: LightingPreset | null;
  /** Lights that cast a shadow this frame (inside the budget). */
  shadowed: readonly Id[];
  /**
   * PERF2: lights whose three.js light has castShadow (a shadow map): the shadowed ones, or with the stable allocation
   * (SPEC §45.2) a sticky union of them where the members not shadowed now have shadow intensity 0.
   */
  casting: readonly Id[];
  /** Lights that want a shadow but are over the budget (warning badge). */
  overBudget: readonly Id[];
  /** The shadow budget in use (maps, or PERF2's shadow renders when a cube counts 6). */
  budget: number;
  /** PERF2: what a point light's cube counts in the budget (2 maps, or 6 renders in Preview). */
  cubeCost: number;
}

/** PERF2: the budget in words for warnings ("8 shadow renders; a point light counts 6"). */
export function budgetText(budget: number, cubeCost: number): string {
  return cubeCost === 6 ? `${budget} shadow renders; a point light's cube counts 6` : `${budget} shadow maps; a point light counts ${cubeCost}`;
}

export const useViewportLighting = create<ViewportLightingState>()(() => ({
  resolved: null, preset: null, shadowed: [], casting: [], overBudget: [], budget: 4, cubeCost: 2,
}));

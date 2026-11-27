// The game's real-time quality (docs/GAME_PLAN.md §12.4): the editor's Preview profile with the game's changes on top
// (src/quality/store.ts overrides). A shadow map only for the lights in the budget (the editor keeps one for every
// light that could cast, which is more samplers than an integrated GPU's 16 once the house's lamps are in), no
// editor helpers, no camera scissor, no depth of field in free roam.
import { qualityActions, type QualityProfile } from '../../quality/index.ts';

export const GAME_QUALITY: Partial<QualityProfile> = {
  helpers: false,
  stableLights: false,
  shadowBudget: 2,
  cubeShadowCost: 2,
  houseLampShadows: 'visible',
  frameScissor: false,
  dof: false,
};

export function installGameQuality(): void {
  qualityActions.setOverrides(GAME_QUALITY);
}

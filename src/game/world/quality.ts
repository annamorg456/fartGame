// The game's real-time quality (docs/GAME_PLAN.md §12.4): the editor's Preview profile with the game's changes on top
// (src/quality/store.ts overrides). A shadow map only for the lights in the budget (the editor keeps one for every
// light that could cast, which is more samplers than an integrated GPU's 16 once the house's lamps are in), no
// editor helpers, no camera scissor, no depth of field in free roam. Lane LB (measured on this laptop, notes D-perf):
// the skin's screen-space blur off and N8AO at its performance setting cost nothing visible and save a few ms; the
// light set is the big saving (world/houseLights.ts). Two levels for the settings screen: High (this) and Low (a 0.75
// render scale, half-resolution AO, no SMAA, one window fill fewer). The engine's adaptive ladder (src/quality/rungs.ts)
// still steps down further while frames run under 30 fps.
import { qualityActions, type QualityProfile } from '../../quality/index.ts';
import type { LightQuality } from './houseLights.ts';
import { roamWorld } from './roam.ts';

export type GameQuality = LightQuality;

export const GAME_QUALITY: Partial<QualityProfile> = {
  helpers: false,
  stableLights: false,
  shadowBudget: 2,
  cubeShadowCost: 2,
  houseLampShadows: 'visible',
  frameScissor: false,
  dof: false,
  subsurface: 0,
  aoQuality: 'performance',
  // The lamps' cube shadow maps cost ~14 ms a frame in the evening (measured); the lamps light without them.
  lampShadow: false,
};

export const GAME_QUALITY_LOW: Partial<QualityProfile> = {
  ...GAME_QUALITY,
  renderScale: 0.75,
  aoHalfRes: true,
  smaa: false,
  sunShadowMap: 1024,
};

let level: GameQuality = 'high';

export function installGameQuality(): void {
  qualityActions.setOverrides(level === 'low' ? GAME_QUALITY_LOW : GAME_QUALITY);
}

/** The settings screen's Quality (High / Low): the profile and the house's light set. */
export function setGameQuality(next: GameQuality): void {
  level = next;
  installGameQuality();
  roamWorld()?.lights.setQuality(next);
}

export const gameQuality = (): GameQuality => level;

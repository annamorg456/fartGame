// The shape of the line pools (GAME_LANES LA 2): a case key, then lines per personality ('any' for everyone).
import type { Personality } from '../../core/contracts.ts';

export type LinePool = Partial<Record<Personality | 'any', readonly string[]>>;
export type LinePools = Readonly<Record<string, LinePool>>;

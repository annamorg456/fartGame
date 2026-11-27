// Every line pool (GAME_LANES LA 2). The director and the story pick from here through core/director/lines.ts.
import { GIRL_LINES } from './girls.ts';
import { SISTER_LINES } from './sister.ts';
import type { LinePools } from './types.ts';

export const LINES: LinePools = { ...GIRL_LINES, ...mergeSister() };

function mergeSister(): Record<string, NonNullable<LinePools[string]>> {
  const out: Record<string, NonNullable<LinePools[string]>> = {};
  for (const [key, pool] of Object.entries(SISTER_LINES)) out[key] = { ...(GIRL_LINES[key] ?? {}), ...pool };
  return out;
}

export type { LinePool, LinePools } from './types.ts';

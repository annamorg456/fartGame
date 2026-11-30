// Every line pool (GAME_LANES LA 2). The director and the story pick from here through core/director/lines.ts.
import { ASK_LINES } from './asks.ts';
import { BARE_LINES } from './bare.ts';
import { CANCEL_LINES } from './cancel.ts';
import { INTRO_LINES } from './intro.ts';
import { BEDTIME_LINES } from './bedtime.ts';
import { POSITION_LINES } from './positions.ts';
import { ROAM_FART_LINES } from './roamFarts.ts';
import { GIRL_LINES } from './girls.ts';
import { SISTER_LINES } from './sister.ts';
import { TALK_LINES } from './talk.ts';
import type { LinePool, LinePools } from './types.ts';

function merged(...sets: LinePools[]): LinePools {
  const out: Record<string, LinePool> = {};
  for (const set of sets) for (const [key, pool] of Object.entries(set)) out[key] = { ...(out[key] ?? {}), ...pool };
  return out;
}

export const LINES: LinePools = merged(GIRL_LINES, SISTER_LINES, ASK_LINES, TALK_LINES, BARE_LINES, INTRO_LINES, BEDTIME_LINES, POSITION_LINES, ROAM_FART_LINES, CANCEL_LINES);

export type { LinePool, LinePools } from './types.ts';

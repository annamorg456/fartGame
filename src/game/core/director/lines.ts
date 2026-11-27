// Picking lines (docs/GAME_PLAN.md §9.1; GAME_LANES LA 2): from the case's pool for the speaker's personality (or the
// pool every personality shares), never the same line twice in a row for the same case and speaker, with the
// placeholders filled in. The memory is a plain object the caller keeps (the director, the story, a talk). Pure.
import type { GirlId, Personality } from '../contracts.ts';
import type { Rand } from '../random.ts';
import { GIRLS } from '../../data/girls.ts';
import { LINES, type LinePools } from '../../data/lines/index.ts';

/** The last line picked per "case|speaker". */
export type LineMemory = Record<string, string>;

export type LineVars = Partial<Record<'him' | 'name' | 'friend' | 'food', string>>;

/** The lines a personality can say for a case (its own pool, else the shared one). */
export function linesFor(key: string, personality: Personality, pools: LinePools = LINES): readonly string[] {
  const pool = pools[key];
  if (!pool) return [];
  return pool[personality] ?? pool.any ?? [];
}

/** Fills {him}, {name}, {friend}, {food}; unknown placeholders stay as they are. */
export function fillLine(text: string, vars: LineVars): string {
  return text.replace(/\{(him|name|friend|food)\}/g, (m, k: keyof LineVars) => vars[k] ?? m);
}

/**
 * A line for `speaker` in case `key`: never the one picked last time for the same case and speaker (when the pool has
 * another). Returns null when the case has no lines for her personality. Writes the pick into `memory`.
 */
export function pickLine(key: string, speaker: GirlId, r: Rand, memory: LineMemory, vars: LineVars = {}, pools: LinePools = LINES): string | null {
  const g = GIRLS[speaker];
  const list = linesFor(key, g.personality, pools);
  if (!list.length) return null;
  const slot = `${key}|${speaker}`;
  const last = memory[slot];
  const options = list.length > 1 ? list.filter((l) => l !== last) : list;
  const line = options[Math.floor(r() * options.length)] ?? list[0]!;
  memory[slot] = line;
  return fillLine(line, { name: g.name, ...vars });
}

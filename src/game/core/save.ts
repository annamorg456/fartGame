// A new game and the save format (docs/GAME_PLAN.md §3): his look and settings, day 1 at 08:00, Sophie with a little
// gas and a good mood, an empty meter. Validation of a stored save (a broken or older one is refused, not guessed).
import type { DressLevel, HisLook, SaveState, ToleranceId } from './types.ts';

export const SAVE_VERSION = 1;
/** Day 1 starts at 08:00 (game minutes since day 1, 00:00). */
export const START_TIME = 8 * 60;

export const DEFAULT_LOOK: HisLook = {
  name: 'Alex',
  face: 0,
  hair: 'short',
  hairColor: '#3b2a1e',
  body: 'normal',
  underwear: 'boxer_briefs',
  underwearColor: '#2f3e5c',
};

export function newSave(o: { him: HisLook; tolerance: ToleranceId; dress: DressLevel; seed: number }): SaveState {
  return {
    version: SAVE_VERSION,
    him: { ...o.him },
    tolerance: o.tolerance,
    dress: o.dress,
    time: START_TIME,
    meter: 0,
    sophie: { gas: 30, mood: 60, digesting: [], flavour: null },
    fridge: [],
    fridgeDay: 0,
    records: {},
    stats: { sessions: 0, faints: 0, sniffs: 0, fed: 0 },
    seed: o.seed >>> 0,
  };
}

const TOLERANCES: readonly ToleranceId[] = ['glass', 'light', 'average', 'tough', 'iron'];
const DRESS: readonly DressLevel[] = ['dressed', 'underwear', 'bare'];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A stored save, or null when it is not one this version can play. */
export function parseSave(raw: unknown): SaveState | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<SaveState>;
  if (s.version !== SAVE_VERSION || !s.him || typeof s.him.name !== 'string') return null;
  if (!TOLERANCES.includes(s.tolerance as ToleranceId) || !DRESS.includes(s.dress as DressLevel)) return null;
  if (!isNum(s.time) || !isNum(s.meter) || !isNum(s.seed) || !s.sophie || !isNum(s.sophie.gas) || !isNum(s.sophie.mood)) return null;
  if (!Array.isArray(s.fridge) || !Array.isArray(s.sophie.digesting) || !s.stats) return null;
  return s as SaveState;
}

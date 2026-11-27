// A new game and the save format (docs/GAME_PLAN.md §3): his look and settings, day 1 at 08:00, every girl with a
// little gas and a good mood (Sophie a bit more of both), an empty meter. Validation of a stored save: S1's version 1
// (Sophie only) is migrated to version 2 (every girl); anything broken is refused, not guessed.
import { GIRL_IDS, type GirlId } from './contracts.ts';
import type { DressLevel, GirlState, HisLook, SaveState, SaveStateV1, ToleranceId } from './types.ts';

export const SAVE_VERSION = 2;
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

/** Each girl's tank and mood on day 1 (the sister's gas stays at 0: she never farts). */
export const START_GIRLS: Readonly<Record<GirlId, { gas: number; mood: number }>> = {
  sophie: { gas: 30, mood: 60 },
  chiara: { gas: 0, mood: 55 },
  kiki: { gas: 35, mood: 55 },
  elena: { gas: 30, mood: 50 },
  maya: { gas: 25, mood: 50 },
};

export const freshGirl = (id: GirlId): GirlState => ({ ...START_GIRLS[id], digesting: [], flavour: null });

export function newGirls(): Record<GirlId, GirlState> {
  return Object.fromEntries(GIRL_IDS.map((id) => [id, freshGirl(id)])) as Record<GirlId, GirlState>;
}

export function newSave(o: { him: HisLook; tolerance: ToleranceId; dress: DressLevel; seed: number }): SaveState {
  return {
    version: SAVE_VERSION,
    him: { ...o.him },
    tolerance: o.tolerance,
    dress: o.dress,
    time: START_TIME,
    meter: 0,
    girls: newGirls(),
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

function isGirl(g: unknown): g is GirlState {
  const s = g as Partial<GirlState> | null;
  return !!s && typeof s === 'object' && isNum(s.gas) && isNum(s.mood) && Array.isArray(s.digesting);
}

/** The fields both versions share, checked. */
function commonOk(s: Partial<SaveState> | Partial<SaveStateV1>): boolean {
  if (!s.him || typeof s.him.name !== 'string') return false;
  if (!TOLERANCES.includes(s.tolerance as ToleranceId) || !DRESS.includes(s.dress as DressLevel)) return false;
  if (!isNum(s.time) || !isNum(s.meter) || !isNum(s.seed)) return false;
  return Array.isArray(s.fridge) && !!s.stats;
}

/** S1's save with every girl added (Sophie keeps her state; the others start fresh). */
export function migrateV1(v1: SaveStateV1): SaveState {
  const { sophie, version: _v, ...rest } = v1;
  return { ...rest, version: SAVE_VERSION, girls: { ...newGirls(), sophie: { ...sophie, flavour: sophie.flavour ?? null } } };
}

/** A stored save, or null when it is not one this version can play (version 1 is migrated). */
export function parseSave(raw: unknown): SaveState | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<SaveState> | Partial<SaveStateV1>;
  if (!commonOk(s)) return null;
  if (s.version === 1) {
    const v1 = s as Partial<SaveStateV1>;
    return isGirl(v1.sophie) ? migrateV1(v1 as SaveStateV1) : null;
  }
  if (s.version !== SAVE_VERSION) return null;
  const v2 = s as Partial<SaveState>;
  if (!v2.girls || typeof v2.girls !== 'object') return null;
  // A girl missing from the save (an older v2) starts fresh; a broken one refuses the save.
  const girls = { ...newGirls() };
  for (const id of GIRL_IDS) {
    const g = (v2.girls as Partial<Record<GirlId, unknown>>)[id];
    if (g === undefined) continue;
    if (!isGirl(g)) return null;
    girls[id] = g;
  }
  return { ...(v2 as SaveState), girls };
}

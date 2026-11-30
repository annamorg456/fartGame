// A session's rules (docs/GAME_PLAN.md §7.2, §7.3): his answer follows his meter (low: he enjoys it or just sniffs;
// high: a gag, a protest; the fart that finishes him: a tap-out), the record of what happened, the result card's
// numbers, and what a faint or a fail does to the save. Pure.
import type { FartKind } from '../data/foods.ts';
import type { Rand } from './random.ts';
import { FAINT_AT, type HitZone } from './stink.ts';
import type { FartGirlId, SessionMode } from './contracts.ts';
import { moodDelta } from './director/people.ts';
import type { SaveState } from './types.ts';

export type Answer = 'none' | 'sniff' | 'enjoy' | 'cough' | 'gag' | 'protest' | 'tapout';

/** From this meter every answer is the gag with the cough (docs/GAME_FEEDBACK.md 6). */
export const GAG_FROM = 70;

/**
 * His answer to a fart of `zone` that will bring his meter to `meterAfter` (docs/GAME_FEEDBACK.md 6: from GAG_FROM a gag
 * and a cough together, 'gag'; a DEADLY one below it a cough; the others by the meter: he enjoys it, sniffs, winces).
 */
export function answerFor(meterAfter: number, r: Rand, zone: HitZone | null = null): Answer {
  if (meterAfter >= FAINT_AT - 1e-6) return 'tapout';
  const x = r();
  if (meterAfter >= GAG_FROM) return 'gag';
  if (zone === 'deadly') return 'cough';
  if (meterAfter >= 40) return x < 0.5 ? 'sniff' : x < 0.65 ? 'enjoy' : 'protest';
  return x < 0.4 ? 'enjoy' : x < 0.8 ? 'sniff' : 'none';
}

export interface SessionRecord {
  farts: number;
  deadly: number;
  strong: number;
  longestRun: number;
  bestStink: number;
  bestZone: HitZone | null;
  bestKind: FartKind | null;
  /** Session seconds when he fainted (null: he did not). */
  faintAt: number | null;
  gasUsed: number;
  /** Scene time of the best fart in the session's document (the result card's replay), or null. */
  bestAt: number | null;
}

export const emptyRecord = (): SessionRecord => ({
  farts: 0, deadly: 0, strong: 0, longestRun: 0, bestStink: 0, bestZone: null, bestKind: null, faintAt: null, gasUsed: 0, bestAt: null,
});

/** Adds one fart to the record (`run`: its place in its run, 1-based; `at`: its scene time, for the replay). */
export function recordFart(rec: SessionRecord, zone: HitZone, kind: FartKind, stink: number, run: number, gas: number, at: number | null = null): SessionRecord {
  const best = stink > rec.bestStink;
  return {
    ...rec,
    farts: rec.farts + 1,
    deadly: rec.deadly + (zone === 'deadly' ? 1 : 0),
    strong: rec.strong + (zone === 'strong' ? 1 : 0),
    longestRun: Math.max(rec.longestRun, run),
    bestStink: best ? stink : rec.bestStink,
    bestZone: best ? zone : rec.bestZone,
    bestKind: best ? kind : rec.bestKind,
    gasUsed: rec.gasUsed + gas,
    bestAt: best ? at : rec.bestAt,
  };
}

export type Outcome = 'fainted' | 'survived';

export interface SessionResult {
  outcome: Outcome;
  record: SessionRecord;
  /** The first girl's mood before and after (the card's line; `moods` has everyone's). */
  moodBefore: number;
  moodAfter: number;
  /** Every girl of the session: her mood before and after. */
  moods?: Array<{ id: FartGirlId; before: number; after: number }>;
  /** A new record of farts before a faint at this tolerance. */
  newRecord: boolean;
  /** What the session was for (the faint by default). */
  mode?: SessionMode;
  /** The tolerance duel: the rival out first ('won'), him ('lost'), or neither or both ('draw'). */
  duel?: 'won' | 'lost' | 'draw';
}

/** What one girl of a session spent. */
export interface GirlSpend {
  id: FartGirlId;
  gasUsed: number;
}

/**
 * The save after a session: each girl's gas spent, her mood up by her own rules (data/girls.ts: a faint pleases her
 * most; Elena likes a faint even more and a survived session not at all), his meter after he wakes up (a faint leaves
 * him at 20; a session he survived keeps what he took), the stats and the tolerance record. `girls` defaults to Sophie
 * having spent the whole record's gas (S1's one-girl session).
 */
export function applySession(save: SaveState, rec: SessionRecord, outcome: Outcome, meterNow: number,
  girls: readonly GirlSpend[] = [{ id: 'sophie', gasUsed: rec.gasUsed }], countsForRecord = true): { save: SaveState; result: SessionResult } {
  const moods: NonNullable<SessionResult['moods']> = [];
  const nextGirls = { ...save.girls };
  for (const g of girls) {
    const before = save.girls[g.id].mood;
    const after = Math.max(0, Math.min(100, before + moodDelta(g.id, { kind: outcome === 'fainted' ? 'faint' : 'survived' })));
    moods.push({ id: g.id, before, after });
    nextGirls[g.id] = { ...save.girls[g.id], gas: Math.max(0, save.girls[g.id].gas - g.gasUsed), mood: after };
  }
  const best = save.records[save.tolerance] ?? 0;
  // Only a session for the faint counts (a duel's farts are half on the other guy; a rated round or a guess is short).
  const newRecord = countsForRecord && outcome === 'fainted' && rec.farts > best;
  const next: SaveState = {
    ...save,
    meter: outcome === 'fainted' ? 20 : Math.min(99, meterNow),
    girls: nextGirls,
    records: newRecord ? { ...save.records, [save.tolerance]: rec.farts } : save.records,
    stats: { ...save.stats, sessions: save.stats.sessions + 1, faints: save.stats.faints + (outcome === 'fainted' ? 1 : 0) },
  };
  const first = moods[0] ?? { before: 0, after: 0 };
  return { save: next, result: { outcome, record: rec, moodBefore: first.before, moodAfter: first.after, moods, newRecord } };
}

/** A session he stopped: the gas the girls spent and his meter as it is; no mood, no record, not counted as a session. */
export function cancelSession(save: SaveState, meterNow: number, girls: readonly GirlSpend[]): SaveState {
  const nextGirls = { ...save.girls };
  for (const g of girls) nextGirls[g.id] = { ...nextGirls[g.id], gas: Math.max(0, nextGirls[g.id].gas - g.gasUsed) };
  return { ...save, meter: Math.min(99, meterNow), girls: nextGirls };
}

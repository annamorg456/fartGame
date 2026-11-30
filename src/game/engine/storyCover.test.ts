// Everything the story, the director's cards, the rare events and the escalation start has a stage on the lean runtime
// (E3A): no position falls back to another one, the two-man stage plays what names a second man, a rated round's man is
// its judge, and the session events the lean flow sends finish every chapter's goals.
import { describe, expect, it } from 'vitest';
import type { PositionId, SessionRequest } from '../core/contracts.ts';
import { FART_GIRL_IDS } from '../core/contracts.ts';
import { TURNS_INTO } from '../core/escalation.ts';
import { RARES } from '../core/director/rares.ts';
import { type Progress, newProgress } from '../core/progress.ts';
import { beatPlayed, chapterGoals, dueBeat, noteStory } from '../core/story/story.ts';
import { BEATS } from '../data/story/index.ts';
import { isBoard } from './boardGame.ts';
import { judging } from './judge.ts';
import { canChange } from './sessionChange.ts';
import { leanPosition } from './positions/index.ts';

const staged = (p: PositionId): boolean => leanPosition(p).id === p;

describe('what the story starts is staged on the lean runtime', () => {
  it('every beat, rare event and escalation has its own position', () => {
    for (const b of BEATS) if (b.then?.session) expect(staged(b.then.session.position), b.id).toBe(true);
    for (const r of RARES) if (r.then.kind === 'session') expect(staged(r.then.position), r.id).toBe(true);
    for (const [from, to] of Object.entries(TURNS_INTO)) {
      if (from === 'passing') continue;
      for (const p of to!) {
        expect(staged(p), `${from} to ${p}`).toBe(true);
        expect(canChange({ kind: 'position', to: p })).toBe(true);
      }
    }
    // The deck's situations (core/director/cards.ts).
    const deck: PositionId[] = ['hip_sniff', 'floor_facesit', 'behind_chair', 'couch_sit', 'seat_box', 'dutch_oven', 'bed_facesit', 'all_fours', 'fart_box', 'real_sit', 'gas_mask'];
    for (const p of deck) expect(staged(p), p).toBe(true);
  });

  it('another man is on the floor beside him in the board game and the duel, and only judges a rated round', () => {
    for (const b of BEATS) {
      const req: SessionRequest | undefined = b.then?.session;
      if (!req?.guys?.length) continue;
      expect(isBoard(req), b.id).toBe(req.mode !== 'rate');
      expect(judging(req), b.id).toBe(req.mode === 'rate');
    }
  });

  it('plays from chapter 1 to free play on the events the lean runtime sends', () => {
    let p: Progress = newProgress(1);
    const session = (req: SessionRequest): void => {
      p = noteStory(p, { kind: 'session', outcome: req.mode ? 'survived' : 'fainted', situation: req.situation, position: req.position, girls: req.girls, also: [req.position] });
    };
    const played: string[] = [];
    for (let i = 0; i < 400 && p.chapter !== 'free'; i++) {
      const b = dueBeat(p, null);
      if (b) {
        played.push(b.id);
        p = beatPlayed(p, b, true, 0);
        for (const g of b.then?.visit ?? []) p = noteStory(p, { kind: 'visit', girl: g });
        if (b.then?.session) session(b.then.session);
        if (b.then?.request) p = noteStory(p, { kind: 'request', request: b.then.request, won: true });
        continue;
      }
      // Between the beats: what a player does in free roam.
      p = noteStory(p, { kind: 'fed', girl: 'sophie' });
      p = noteStory(p, { kind: 'sniff' });
      p = noteStory(p, { kind: 'pov' });
      session({ situation: 'want_more', position: 'floor_facesit', girls: [FART_GIRL_IDS[i % FART_GIRL_IDS.length]!] });
    }
    expect(p.chapter, `stuck: ${JSON.stringify(chapterGoals(p).filter((g) => !g.done).map((g) => g.goal.id))}`).toBe('free');
    expect(played).toEqual(expect.arrayContaining(['ch1_end', 'ch2_sleepover', 'ch3_board_game', 'ch4_contest', 'ch5_finale', 'ch5_end']));
  });
});

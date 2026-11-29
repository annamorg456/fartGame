import { describe, expect, it } from 'vitest';
import { LINES } from '../data/lines/index.ts';
import { answerBare, BARE_ASK_AGAIN_AT, BARE_ASK_AT, BARE_CHOICES, bareAskDue, bareAskKey, bareReplyKey, type BareAskContext, freshBareAsk } from './bareAsk.ts';
import { pickLine } from './director/lines.ts';
import { rand } from './random.ts';

const ctx = (o: Partial<BareAskContext> = {}): BareAskContext => ({ meter: 0, farts: 0, enabled: true, canBare: true, fainting: false, ...o });

describe('going bare in a session (docs/GAME_FEEDBACK.md 7)', () => {
  it('asks the first time his meter passes 40, not before', () => {
    const s = freshBareAsk(false);
    expect(bareAskDue(s, ctx({ meter: BARE_ASK_AT - 0.5, farts: 2 }))).toBeNull();
    expect(bareAskDue(s, ctx({ meter: BARE_ASK_AT, farts: 3 }))).toBe('first');
    expect(bareAskDue(s, ctx({ meter: 72, farts: 3 }))).toBe('first');
  });

  it('take them off: Bare for the rest of the session, never asked again', () => {
    const s = answerBare(freshBareAsk(false), 'off', 3);
    expect(s.bare).toBe(true);
    expect(bareAskDue(s, ctx({ meter: 90, farts: 6 }))).toBeNull();
  });

  it('keep them on: once more around 80, after at least one more fart, then never', () => {
    const kept = answerBare(freshBareAsk(false), 'keep', 3);
    expect(kept.bare).toBe(false);
    expect(bareAskDue(kept, ctx({ meter: 60, farts: 4 }))).toBeNull();
    // A big fart took him from 30 to 85 at the first question: not asked twice in a row.
    expect(bareAskDue(kept, ctx({ meter: 85, farts: 3 }))).toBeNull();
    expect(bareAskDue(kept, ctx({ meter: BARE_ASK_AGAIN_AT, farts: 4 }))).toBe('again');
    const twice = answerBare(kept, 'keep', 4);
    expect(bareAskDue(twice, ctx({ meter: 95, farts: 6 }))).toBeNull();
    expect(answerBare(kept, 'off', 4).bare).toBe(true);
  });

  it('never asks when the session is already Bare, the setting is off, Bare cannot be shown, or he is fainting', () => {
    expect(bareAskDue(freshBareAsk(true), ctx({ meter: 50, farts: 3 }))).toBeNull();
    expect(bareAskDue(freshBareAsk(false), ctx({ meter: 50, farts: 3, enabled: false }))).toBeNull();
    expect(bareAskDue(freshBareAsk(false), ctx({ meter: 50, farts: 3, canBare: false }))).toBeNull();
    expect(bareAskDue(freshBareAsk(false), ctx({ meter: 50, farts: 3, fainting: true }))).toBeNull();
  });

  it('offers "Keep them on" and "Take them off" (keep is the smoke check\'s keep-going answer)', () => {
    expect(BARE_CHOICES.map((c) => c.label)).toEqual(['Keep them on', 'Take them off']);
    expect(BARE_CHOICES[0]!.id).toBe('keep');
  });

  it('has varied lines for every girl who farts, for each question and answer', () => {
    const memory = {};
    for (const key of [bareAskKey('first'), bareAskKey('again'), bareReplyKey('off'), bareReplyKey('keep')]) {
      for (const girl of ['sophie', 'kiki', 'elena', 'maya'] as const) {
        const r = rand(7);
        const a = pickLine(key, girl, r, memory);
        const b = pickLine(key, girl, r, memory);
        expect(a, `${key} for ${girl}`).toBeTruthy();
        // Never the same line twice in a row.
        expect(b).not.toBe(a);
      }
    }
    expect(LINES.bare_ask?.teaser).toContain('Getting warm down there... should these come off?');
  });
});

import { describe, expect, it } from 'vitest';
import { FOURS_ASK_BELOW, FOURS_ASK_FROM, FOURS_CHOICES, foursAskDue, foursReplyKey } from './foursAsk.ts';

const ctx = { farts: FOURS_ASK_FROM, meter: 30, asked: false, canSwitch: true, fainting: false };

describe('her "Want me on all fours?" in the floor session', () => {
  it('asks once a few farts in, while he is not near the edge', () => {
    expect(foursAskDue(ctx)).toBe(true);
    expect(foursAskDue({ ...ctx, farts: FOURS_ASK_FROM - 1 })).toBe(false);
    expect(foursAskDue({ ...ctx, asked: true })).toBe(false);
    expect(foursAskDue({ ...ctx, meter: FOURS_ASK_BELOW })).toBe(false);
  });

  it('never asks without the place\'s all-fours library or with a faint on its way', () => {
    expect(foursAskDue({ ...ctx, canSwitch: false })).toBe(false);
    expect(foursAskDue({ ...ctx, fainting: true })).toBe(false);
  });

  it('offers all fours or staying, each with its reply', () => {
    expect(FOURS_CHOICES.map((c) => c.id)).toEqual(['fours', 'stay']);
    expect(foursReplyKey('fours')).toBe('fours_yes');
    expect(foursReplyKey('stay')).toBe('fours_no');
  });
});

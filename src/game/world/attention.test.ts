import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ASKED_FOR, BIG_GAP, CARRIES_FOR, claimAttention, errandFor, GAP, type Held, mayStart, resetAttention, settled, startErrand, tickAttention, watchAttention } from './attention.ts';

let held: Held = null;
let carrying = false;
const pass = (seconds: number): void => {
  for (let t = 0; t < seconds; t += 0.5) tickAttention(0.5);
};

describe('nothing overlaps', () => {
  beforeEach(() => {
    held = null;
    carrying = false;
    resetAttention();
    watchAttention({ held: () => held, carrying: () => carrying });
  });
  afterEach(() => watchAttention(null));

  it('starts at once in a fresh world, and never while something is on', () => {
    pass(1);
    expect(mayStart()).toBe(true);
    for (const h of ['passing', 'small', 'big', 'away'] as const) {
      held = h;
      pass(1);
      expect(mayStart()).toBe(false);
    }
  });
  it('gives him a moment after a dialog, a longer one after a session', () => {
    held = 'small';
    pass(2);
    held = null;
    pass(GAP - 1);
    expect(settled()).toBe(false);
    pass(1);
    expect(settled()).toBe(true);
    held = 'big';
    pass(2);
    held = null;
    pass(GAP + 1);
    expect(settled()).toBe(false);
    pass(BIG_GAP - GAP);
    expect(settled()).toBe(true);
  });
  it('an ignored Sniff prompt asks for no moment after it', () => {
    held = 'passing';
    pass(8);
    held = null;
    pass(1);
    expect(mayStart()).toBe(true);
  });
  it('the user\'s case: Kiki asks for beans, and nothing starts until he has brought them', () => {
    held = 'small';
    pass(5);
    held = null;
    startErrand('kiki');
    pass(GAP + 5);
    expect(mayStart()).toBe(false);
    expect(errandFor()).toBe('kiki');
    // The fridge, then the beans in his hands.
    held = 'small';
    pass(4);
    held = null;
    carrying = true;
    pass(40);
    expect(mayStart()).toBe(false);
    // He gives them to her: a moment later the house may go on.
    carrying = false;
    pass(GAP - 1);
    expect(mayStart()).toBe(false);
    pass(2);
    expect(mayStart()).toBe(true);
  });
  it('does not wait for ever: an errand he forgets, food he keeps', () => {
    startErrand('kiki');
    pass(ASKED_FOR + 1);
    expect(mayStart()).toBe(true);
    carrying = true;
    pass(CARRIES_FOR - 2);
    expect(mayStart()).toBe(false);
    pass(4);
    expect(mayStart()).toBe(true);
  });
  it('an errand waits while something else is on', () => {
    startErrand('elena', 20);
    held = 'big';
    pass(60);
    held = null;
    pass(5);
    expect(errandFor()).toBe('elena');
  });
  it('holds the others back while one event is under way', () => {
    pass(1);
    const done = claimAttention();
    expect(mayStart()).toBe(false);
    expect(settled()).toBe(true);
    done();
    done();
    expect(mayStart()).toBe(true);
  });
  it('is quiet with no runtime (tests, the studio)', () => {
    watchAttention(null);
    startErrand('kiki');
    expect(mayStart()).toBe(true);
  });
});

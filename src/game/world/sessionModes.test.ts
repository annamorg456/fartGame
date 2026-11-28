import { describe, expect, it } from 'vitest';
import { zonesFor } from '../core/bar.ts';
import { FAINT_AT } from '../core/stink.ts';
import { AutoBar } from './autoBar.ts';
import { RATE_ACTS_PER_GIRL, SessionModes } from './sessionModes.ts';
import { sisterOutIn, stageable } from './household.ts';

describe('session modes (LC: the rated round, the guess, the duel)', () => {
  it('the faint mode needs none of it', () => {
    const m = new SessionModes({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] });
    expect(m.mode).toBe('faint');
    expect(m.allowsRun).toBe(true);
    expect(m.screenAfter).toBe(false);
    m.noteAct();
    expect(m.roundOver).toBe(false);
    expect(m.rival).toBeNull();
    expect(m.duelResult('fainted', 100)).toBeUndefined();
  });

  it('a rated round is over once every girl did her acts, one press each (no runs), and a screen follows', () => {
    const m = new SessionModes({ situation: 'contest', position: 'floor_facesit', girls: ['kiki', 'elena', 'maya'], guys: ['marco'], mode: 'rate' });
    expect(m.rateTotal).toBe(3 * RATE_ACTS_PER_GIRL);
    expect(m.allowsRun).toBe(false);
    expect(m.screenAfter).toBe(true);
    for (let i = 0; i < m.rateTotal - 1; i++) m.noteAct();
    expect(m.roundOver).toBe(false);
    m.noteAct();
    expect(m.roundOver).toBe(true);
    // A judge is no rival.
    expect(m.rival).toBeNull();
  });

  it('a guess is one act', () => {
    const m = new SessionModes({ situation: 'passing_fart', position: 'hip_sniff', girls: ['sophie'], mode: 'guess' });
    m.noteAct();
    expect(m.roundOver).toBe(true);
    expect(m.screenAfter).toBe(true);
  });

  it('the duel: the rival takes the farts on him and a share of his neighbour\'s; out first, he loses', () => {
    const m = new SessionModes({ situation: 'duel', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'], mode: 'duel' });
    expect(m.rival?.name).toBe('Luca');
    expect(m.rivalTolerance).toBe('tough');
    const onRival = m.rivalFart(30, 'faceSitSquat', false, 10)!;
    expect(onRival).toBeGreaterThan(0);
    const before = m.rival!.meter.meter;
    expect(m.rivalFart(30, 'faceSitSquat', true, 20)).toBeNull();
    expect(m.rival!.meter.meter).toBeGreaterThan(before);
    expect(m.rival!.meter.meter - before).toBeLessThan(onRival);
    for (let i = 0; i < 200 && !m.rivalGoing; i++) m.rivalFart(60, 'faceSitSquat', false, 30 + i);
    expect(m.rival!.meter.meter).toBe(FAINT_AT);
    expect(m.rivalGoing).toBe(true);
    expect(m.rivalDone(m.rival!.outAt! - 0.1)).toBe(false);
    expect(m.rivalDone(m.rival!.outAt!)).toBe(true);
    expect(m.duelResult('survived', 40)).toBe('won');
    expect(m.duelResult('fainted', 100)).toBe('draw');
  });

  it('the duel when both run out of gas: the lower meter lasted better', () => {
    const m = new SessionModes({ situation: 'duel', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'], mode: 'duel' });
    m.rivalFart(30, 'faceSitSquat', false, 1);
    const r = m.rival!.meter.meter;
    expect(m.duelResult('survived', r + 20)).toBe('lost');
    expect(m.duelResult('survived', Math.max(0, r - 20))).toBe('won');
    expect(m.duelResult('fainted', 100)).toBe('lost');
  });
});

describe('Auto timing (the bar presses itself)', () => {
  it('waits a moment, then presses inside the zone it aims for and not outside', () => {
    const a = new AutoBar();
    const zones = zonesFor(100);
    // At t = period / 2 the cursor is in the middle (DEADLY: inside every aim).
    const period = 1.2;
    expect(a.press({ phase: 'aim', key: 'k', aimT: 0.1, period, zones })).toBe(false);
    expect(a.press({ phase: 'aim', key: 'k', aimT: period / 2, period, zones })).toBe(true);
    // At the bar's edge (t = 0 or a whole sweep) the cursor is in the dud: never.
    expect(a.press({ phase: 'aim', key: 'k', aimT: period * 2, period, zones })).toBe(false);
  });
});

describe('the house (what it can stage)', () => {
  it('never puts the sister in their bed and nobody "away" in a spot', () => {
    expect(stageable('chiara', 'sleep')).toBe(false);
    expect(stageable('chiara', 'bed_phone')).toBe(false);
    expect(stageable('chiara', 'read')).toBe(true);
    expect(stageable('sophie', 'sleep')).toBe(true);
    expect(stageable('kiki', 'away')).toBe(false);
    expect(sisterOutIn({ from: 0, to: 480, activity: 'sleep', room: 'bedroom' })).toBe(true);
    expect(sisterOutIn({ from: 600, to: 700, activity: 'away', room: null })).toBe(true);
    expect(sisterOutIn({ from: 700, to: 760, activity: 'call', room: 'living' })).toBe(false);
  });
});

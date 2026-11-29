import { describe, expect, it } from 'vitest';
import {
  BEATS, beatOf, beatText, FAST_NEEDED, finished, LOOK_NEEDED, RUN_GIVE_UP, SNEAK_NEEDED, startState, STEP_TITLES, stepState,
  type BeatId, type TutorialCounters, TUTORIAL_STEPS, type TutorialState, zeroCounters,
} from './tutorialSteps.ts';

/** Plays ticks with `patch` applied to the counters until the beat changes (or `max` ticks). */
function tickUntilMoved(s: TutorialState, c: TutorialCounters, max = 3): TutorialState {
  let out = s;
  for (let i = 0; i < max && out.index === s.index; i++) out = stepState(out, c);
  return out;
}

describe('the tutorial beats', () => {
  it('walks steps 1 to 9 in order, every step with at least one beat', () => {
    const steps = BEATS.map((b) => b.step);
    expect(steps[0]).toBe(1);
    expect(steps[steps.length - 1]).toBe(TUTORIAL_STEPS);
    for (let i = 1; i < steps.length; i++) expect(steps[i]! - steps[i - 1]!).toBeGreaterThanOrEqual(0);
    for (let n = 1; n <= TUTORIAL_STEPS; n++) expect(steps).toContain(n);
    expect(STEP_TITLES).toHaveLength(TUTORIAL_STEPS);
    expect(new Set(BEATS.map((b) => b.id)).size).toBe(BEATS.length);
  });

  it('covers what the brief asks: look, walk, sneak, POV, fridge, give, talk, sniff, want more, the bar, a run, the meter, the card, the tips', () => {
    const ids = BEATS.map((b) => b.id);
    const wanted: BeatId[] = ['look', 'walk', 'sneak', 'pov', 'third', 'to_fridge', 'open_fridge', 'pick_food', 'to_sophie', 'give', 'gas_bar',
      'talk', 'answer', 'sniff', 'watch', 'want_more', 'bar', 'run', 'meter', 'result', 'fast', 'wait', 'menu', 'freeplay'];
    expect(ids).toEqual(wanted);
  });

  it('points at the HUD parts it talks about', () => {
    const target = (id: BeatId) => BEATS.find((b) => b.id === id)!.target;
    expect(target('gas_bar')).toEqual({ kind: 'hud', id: 'hud-gas' });
    expect(target('sniff')).toEqual({ kind: 'hud', id: 'sniff-button' });
    expect(target('bar')).toEqual({ kind: 'hud', id: 'fart-bar' });
    expect(target('meter')).toEqual({ kind: 'hud', id: 'session-meter' });
    expect(target('walk')).toMatchObject({ kind: 'world', id: 'marker' });
    expect(target('to_fridge')).toMatchObject({ kind: 'world', id: 'fridge' });
    expect(target('to_sophie')).toMatchObject({ kind: 'world', id: 'sophie' });
  });

  it('every beat shows keys or is an info beat with Next (or a watch beat)', () => {
    for (const b of BEATS) expect(b.keys.length > 0 || b.next || b.id === 'watch').toBe(true);
  });

  it('waits on each beat until it is done, one beat a tick', () => {
    let c = zeroCounters();
    let s = startState(c);
    // Nothing done: nothing moves, however many ticks.
    for (let i = 0; i < 5; i++) s = stepState(s, c);
    expect(beatOf(s)!.id).toBe('look');
    // A little look is not enough; the whole of it is.
    c = { ...c, looked: LOOK_NEEDED / 2 };
    s = stepState(s, c);
    expect(beatOf(s)!.id).toBe('look');
    c = { ...c, looked: LOOK_NEEDED + 0.01 };
    s = stepState(s, c);
    expect(beatOf(s)!.id).toBe('walk');
    // The next beat starts from the counters of its start (the look done before does not count for later beats).
    expect(s.at.looked).toBeCloseTo(LOOK_NEEDED + 0.01);
  });

  it('plays a whole tutorial to the end with the counters a player makes', () => {
    let c = zeroCounters();
    let s = startState(c);
    const go = (patch: Partial<TutorialCounters>, expectNext: BeatId | 'end'): void => {
      c = { ...c, ...patch };
      s = tickUntilMoved(s, c);
      expect(finished(s) ? 'end' : beatOf(s)!.id).toBe(expectNext);
    };
    go({ looked: 2 }, 'walk');
    go({ atMarker: true }, 'sneak');
    go({ atMarker: false, sneaked: SNEAK_NEEDED }, 'pov');
    go({ camMode: 'pov', povs: 1 }, 'third');
    go({ camMode: 'third' }, 'to_fridge');
    go({ nearFridge: true }, 'open_fridge');
    go({ fridgeOpen: true }, 'pick_food');
    go({ fridgeOpen: false, carrying: true, nearFridge: false }, 'to_sophie');
    go({ nearSophie: true }, 'give');
    go({ carrying: false, fed: 1 }, 'gas_bar');
    // An info beat waits for Next.
    s = stepState(s, c);
    expect(beatOf(s)!.id).toBe('gas_bar');
    go({ acks: 1 }, 'talk');
    go({ dialog: true, talks: 1 }, 'answer');
    go({ dialog: false, storms: 1, sniffPrompt: true }, 'sniff');
    go({ sniffPrompt: false, phase: 'cutscene', cutscenes: 1 }, 'watch');
    // "Want more?" comes up at the end of the cut scene (the phase is still the cut scene's): the coach says yes to it.
    go({ phase: 'cutscene', wantMore: true, dialog: true }, 'want_more');
    go({ phase: 'cutscene' }, 'want_more');
    go({ wantMore: false, dialog: false, phase: 'session', sessions: 1, barPhase: 'aim' }, 'bar');
    go({ farts: 1, barPhase: 'playing' }, 'run');
    go({ barPhase: 'run', runBars: 1 }, 'run');
    go({ barPhase: 'playing', farts: 2 }, 'meter');
    go({ passedOut: true, barPhase: 'faint' }, 'result');
    go({ phase: 'result', fainted: true, barPhase: 'done' }, 'result');
    go({ phase: 'roam' }, 'fast');
    go({ fastSeconds: FAST_NEEDED }, 'wait');
    go({ acks: 2 }, 'menu');
    go({ menus: 1, menuOpen: true }, 'menu');
    go({ menuOpen: false }, 'freeplay');
    go({ acks: 3 }, 'end');
  });

  it('gives the food in the same moment it reaches her: both beats pass, one tick each', () => {
    let c: TutorialCounters = { ...zeroCounters(), carrying: true };
    let s: TutorialState = { index: BEATS.findIndex((b) => b.id === 'to_sophie'), at: c };
    c = { ...c, carrying: false, fed: 1, nearSophie: true };
    s = stepState(s, c);
    expect(beatOf(s)!.id).toBe('give');
    s = stepState(s, c);
    expect(beatOf(s)!.id).toBe('gas_bar');
  });

  it('the run beat never stalls: a quick bar shown and gone, or enough farts, or the faint', () => {
    const at = { ...zeroCounters(), phase: 'session', farts: 1 };
    const run = BEATS.find((b) => b.id === 'run')!;
    expect(run.done({ ...at, farts: 2 }, at)).toBe(false);
    expect(run.done({ ...at, runBars: 1, barPhase: 'run' }, at)).toBe(false);
    expect(run.done({ ...at, runBars: 1, barPhase: 'playing' }, at)).toBe(true);
    expect(run.done({ ...at, farts: RUN_GIVE_UP }, at)).toBe(true);
    expect(run.done({ ...at, passedOut: true }, at)).toBe(true);
    // Its text follows the bar: the quick bar says so.
    expect(beatText(run, { ...at, barPhase: 'run' })).toMatch(/quick second bar/i);
    expect(beatText(run, { ...at, barPhase: 'aim' })).toMatch(/middle/i);
  });

  it('the menu beat moves on when the menu was opened and closed, or with Next', () => {
    const at = zeroCounters();
    const menu = BEATS.find((b) => b.id === 'menu')!;
    expect(menu.done({ ...at, menus: 1, menuOpen: true }, at)).toBe(false);
    expect(menu.done({ ...at, menus: 1, menuOpen: false }, at)).toBe(true);
    expect(menu.done({ ...at, acks: 1 }, at)).toBe(true);
  });

  it('the fridge and talk beats tell him what to do again when he wanders off', () => {
    const pick = BEATS.find((b) => b.id === 'pick_food')!;
    expect(beatText(pick, { ...zeroCounters(), fridgeOpen: false })).toMatch(/again/);
    const answer = BEATS.find((b) => b.id === 'answer')!;
    expect(beatText(answer, { ...zeroCounters(), dialog: false })).toMatch(/again/);
    const result = BEATS.find((b) => b.id === 'result')!;
    expect(beatText(result, { ...zeroCounters(), phase: 'result', fainted: false })).toMatch(/ran out of gas/);
  });

  it('progress bars count from the beat start, capped at 1', () => {
    const look = BEATS.find((b) => b.id === 'look')!;
    const at = { ...zeroCounters(), looked: 3 };
    expect(look.progress!({ ...at, looked: 3 + LOOK_NEEDED / 2 }, at)).toBeCloseTo(0.5);
    expect(look.progress!({ ...at, looked: 30 }, at)).toBe(1);
  });
});

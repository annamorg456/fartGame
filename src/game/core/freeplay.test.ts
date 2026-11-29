import { describe, expect, it } from 'vitest';
import { DEFAULT_CHOICE, SCENARIOS, scenarioOf, validChoice } from './freeplay.ts';

describe('free play (pick a scenario, no progress)', () => {
  it('lists each scenario once, with what the lean runtime can stage now', () => {
    const ids = SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SCENARIOS.filter((s) => s.ready).map((s) => s.id)).toEqual(expect.arrayContaining(['facesit_floor', 'talk_storm', 'sniff_couch', 'sniff_stove', 'facesit_kitchen', 'roam_loaded']));
    // W3: the couch real sit and dinner behind her chair.
    expect(scenarioOf('couch_sit').ready).toBe(true);
    expect(scenarioOf('dinner_chair').ready).toBe(true);
    // W4: the bed face-sit and the dutch oven play on the lean runtime.
    expect(scenarioOf('bed_facesit').ready).toBe(true);
    expect(scenarioOf('dutch_oven').ready).toBe(true);
    // W5: the fart box and hide and seek's closet.
    expect(scenarioOf('fart_box').ready).toBe(true);
    expect(scenarioOf('hide_seek').ready).toBe(true);
    expect(scenarioOf(DEFAULT_CHOICE.scenario).ready).toBe(true);
  });

  it('never starts a scenario that is not ready, and keeps her gas within 0 to 100', () => {
    // Every scenario plays now (E2): one is switched off for the check, and back on.
    const duel = SCENARIOS.find((x) => x.id === 'duel') as { id: 'duel'; ready: boolean };
    duel.ready = false;
    expect(validChoice({ ...DEFAULT_CHOICE, scenario: 'duel' }).scenario).toBe('facesit_floor');
    duel.ready = true;
    expect(validChoice({ ...DEFAULT_CHOICE, scenario: 'duel' }).scenario).toBe('duel');
    expect(validChoice({ ...DEFAULT_CHOICE, scenario: 'dutch_oven' }).scenario).toBe('dutch_oven');
    expect(validChoice({ ...DEFAULT_CHOICE, scenario: 'sniff_stove' }).scenario).toBe('sniff_stove');
    expect(validChoice({ ...DEFAULT_CHOICE, gas: 140 }).gas).toBe(100);
    expect(validChoice({ ...DEFAULT_CHOICE, gas: -5 }).gas).toBe(0);
  });
});

// A session simulator for balance (docs/GAME_PLAN.md §7, §7.1; GAME_BATCHES S3.5; GAME_LANES LA 9): plays sessions
// headless over the real rules (core/bar.ts zones, speed-up, runs and affordability; core/stink.ts stink, build-up and
// recovery) with a player model (where a press lands around the middle, worse as the cursor speeds up) and the
// session's timing (the setup shot, the time to aim, the beat, the runs' gaps). Read-only use of LB's rules; the
// numbers it recommends go to LC (game-runner/notes/LA.md). Pure.
import { affordable, MAX_RUN, periodFor, startsRun, zoneAt, zonesFor } from '../bar.ts';
import type { PositionId } from '../contracts.ts';
import { rand, type Rand } from '../random.ts';
import { addFart, fainted, freshMeter, HITS, type PositionId as StinkPosition, stinkOf, tickMeter } from '../stink.ts';
import type { FoodId, ToleranceId } from '../types.ts';
import { FOODS } from '../../data/foods.ts';

/** The contract's positions on core/stink.ts's table. */
export const STINK_POSITION: Readonly<Record<PositionId, StinkPosition>> = {
  floor_facesit: 'faceSitSquat', bed_facesit: 'faceSitSquat', real_sit: 'faceSitReal', couch_sit: 'faceSitReal', all_fours: 'allFours',
  behind_chair: 'chair', hip_sniff: 'hipSniff', seat_box: 'seatBox', dutch_oven: 'dutchOven', fart_box: 'fartBox', gas_mask: 'gasMask', passing: 'passing',
  bed_pillow: 'faceSitSquat', dutch_flat: 'dutchOven',
};

export type Skill = 'casual' | 'good' | 'sharp';
/** The spread of his presses around the middle (share of the bar) at the first sweep's speed. */
export const SKILL_SPREAD: Readonly<Record<Skill, number>> = { casual: 0.16, good: 0.09, sharp: 0.05 };

/** S1's session timing (world/sessionRun.ts): the setup shot, the beat before the next bar, a run's follow-up gap. */
export const TIMING = { setup: 2.6, beat: 4.6, runGap: 0.95, reach: 1.4 } as const;

export interface SimSessionOptions {
  tolerance: ToleranceId;
  position: PositionId;
  /** Each girl's gas at the start (turns between them, one bar each). */
  gas: readonly number[];
  food: FoodId | null;
  skill: Skill;
  meter?: number;
  /** Balance knobs to try: every hit's stink, every hit's gas, the build-up a fart leaves (1 = as built). */
  stinkScale?: number;
  gasScale?: number;
  buildScale?: number;
}

export interface SimSessionResult {
  fainted: boolean;
  farts: number;
  deadly: number;
  seconds: number;
}

function gauss(r: Rand): number {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** Where a press lands: around the middle, spread by skill and by the cursor's speed. */
function pressAt(skill: Skill, period: number, run: boolean, r: Rand): number {
  const speed = (1.25 / period) ** 0.7 * (run ? 1.25 : 1);
  return Math.min(1, Math.max(0, 0.5 + gauss(r) * SKILL_SPREAD[skill] * speed));
}

/** One session to its faint or until every girl is out of gas. */
export function simulateSession(o: SimSessionOptions, r: Rand): SimSessionResult {
  const pos = STINK_POSITION[o.position];
  const foodStink = o.food ? FOODS[o.food].stink : 1;
  const gas = [...o.gas];
  const gasK = o.gasScale ?? 1;
  let meter = freshMeter(o.meter ?? 0);
  let t = TIMING.setup;
  let farts = 0;
  let deadly = 0;
  let turn = 0;
  const tick = (dt: number): void => {
    meter = tickMeter(meter, dt);
  };
  tick(TIMING.setup);
  for (let guard = 0; guard < 400; guard++) {
    if (gas.every((g) => affordable('dud', g / gasK) === null)) return { fainted: false, farts, deadly, seconds: t };
    // Next girl with gas.
    while (affordable('dud', gas[turn % gas.length]! / gasK) === null) turn++;
    const g = turn % gas.length;
    turn++;
    // Aiming takes about one sweep and a bit.
    const period = periodFor(farts);
    const aim = period * (0.8 + r() * 0.8);
    tick(aim);
    t += aim;
    let run = 1;
    let x = pressAt(o.skill, period, false, r);
    for (;;) {
      const zone = affordable(zoneAt(x, zonesFor(gas[g]!, run > 1)), gas[g]! / gasK);
      if (!zone) break;
      gas[g] = Math.max(0, gas[g]! - HITS[zone].gas * gasK);
      farts++;
      if (zone === 'deadly') deadly++;
      const before = meter.concentration;
      meter = addFart(meter, stinkOf(zone, pos, foodStink, run - 1) * (o.stinkScale ?? 1), pos, o.tolerance);
      meter = { ...meter, concentration: before + (meter.concentration - before) * (o.buildScale ?? 1) };
      if (fainted(meter)) return { fainted: true, farts, deadly, seconds: t + TIMING.reach };
      if (!startsRun(zone) || run >= MAX_RUN) break;
      // The quick bar (1 s to react): pressed in time most of the time.
      if (r() > 0.85) break;
      run++;
      tick(TIMING.runGap);
      t += TIMING.runGap;
      x = pressAt(o.skill, period * 0.7, true, r);
    }
    tick(TIMING.beat);
    t += TIMING.beat;
    if (fainted(meter)) return { fainted: true, farts, deadly, seconds: t };
  }
  return { fainted: fainted(meter), farts, deadly, seconds: t };
}

export interface SimStats {
  faintRate: number;
  medianSeconds: number;
  medianFarts: number;
  deadlyShare: number;
}

/** Many sessions: the faint rate, the median length (s) and farts of the fainted ones, the share of deadly hits. */
export function sessionStats(o: SimSessionOptions, runs = 400, seed = 1): SimStats {
  const r = rand(seed);
  const res = Array.from({ length: runs }, () => simulateSession(o, r));
  const f = res.filter((x) => x.fainted);
  const med = (xs: number[]): number => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)]!;
  };
  const allFarts = res.reduce((a, x) => a + x.farts, 0);
  return {
    faintRate: f.length / runs,
    medianSeconds: med(f.map((x) => x.seconds)),
    medianFarts: med(f.map((x) => x.farts)),
    deadlyShare: allFarts ? res.reduce((a, x) => a + x.deadly, 0) / allFarts : 0,
  };
}

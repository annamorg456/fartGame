import { describe, expect, it } from 'vitest';
import { BLINK_REFRACTORY_S, blinkRate, blinkStarts, CALM_BLINKS, lifeBlinkAt, REST_BLINK_RATE } from './blinks.ts';
import { attentionRamp, EYE_LEAD_S, gazeAt, glancesNear, type GazeState, saccadeTime, vergenceDeg } from './gaze.ts';
import { idleLife, weightSide } from './idle.ts';
import {
  busySpans, crossArmsVariant, duckAt, FIDGET_MARGIN, FIDGETS, type PostureSpan, scheduleFidgets, type Span, withFidgets,
} from './pool.ts';
import { DEFAULT_LIFE, isDefaultLife, lifeOf, mergeLife } from './settings.ts';

const STAND: PostureSpan[] = [{ start: 0, end: 1000, posture: 'stand', clipId: 'clip.idle_breathing' }];
const all = (): string => 'x';

describe('life settings', () => {
  it('defaults when absent, clamps and recognises the defaults', () => {
    expect(lifeOf({})).toEqual(DEFAULT_LIFE);
    expect(lifeOf({ life: { liveliness: 7 } as never }).liveliness).toBe(1);
    expect(isDefaultLife(mergeLife(lifeOf({}), {}))).toBe(true);
    expect(isDefaultLife(mergeLife(lifeOf({}), { speakers: true }))).toBe(false);
  });
});

describe('fidget pool scheduling', () => {
  const busy: Span[] = [{ start: 20, end: 26 }, { start: 60, end: 61, reaction: true }, { start: 100, end: 140 }];
  const list = scheduleFidgets({ seed: 12345, liveliness: 0.5, horizon: 300, postures: STAND, busy, clipFor: (d) => d.clips[0]! });

  it('never overlaps itself or a busy span, and never repeats a fidget twice in a row', () => {
    expect(list.length).toBeGreaterThan(5);
    for (let i = 0; i < list.length; i++) {
      const f = list[i]!;
      for (const s of busy) expect(f.start + f.length + FIDGET_MARGIN <= s.start || f.start >= s.end + FIDGET_MARGIN).toBe(true);
      if (i > 0) {
        const p = list[i - 1]!;
        expect(f.start).toBeGreaterThanOrEqual(p.start + p.length);
        expect(f.fidget).not.toBe(p.fidget);
      }
    }
  });

  it('is deterministic and keeps to the posture spans', () => {
    const again = scheduleFidgets({ seed: 12345, liveliness: 0.5, horizon: 300, postures: STAND, busy, clipFor: (d) => d.clips[0]! });
    expect(again).toEqual(list);
    const mixed: PostureSpan[] = [
      { start: 0, end: 50, posture: 'stand', clipId: 'clip.idle_breathing' },
      { start: 50, end: 120, posture: 'sit', clipId: 'clip.sit_couch' },
      { start: 120, end: 200, posture: null, clipId: 'clip.kneel' },
    ];
    for (const f of scheduleFidgets({ seed: 3, liveliness: 1, horizon: 200, postures: mixed, busy: [], clipFor: (d) => d.clips[0]! })) {
      const def = FIDGETS.find((d) => d.id === f.fidget)!;
      const span = mixed.find((s) => f.start >= s.start && f.start < s.end)!;
      expect(span.posture).toBe(def.posture);
      expect(f.start + f.length).toBeLessThanOrEqual(span.end);
    }
  });

  it('fidgety characters fidget more often than calm ones; a 30 s idle fidgets', () => {
    const count = (liveliness: number): number => scheduleFidgets({ seed: 9, liveliness, horizon: 600, postures: STAND, busy: [], clipFor: (d) => d.clips[0]! }).length;
    expect(count(1)).toBeGreaterThan(count(0) * 2);
    for (const seed of [1, 2, 3, 4, 5]) {
      const first = scheduleFidgets({ seed, liveliness: 0.5, horizon: 30, postures: STAND, busy: [], clipFor: all });
      expect(first.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('skips fidgets without a clip, base fidgets only over their bases, merges as blocks', () => {
    const sit: PostureSpan[] = [{ start: 0, end: 500, posture: 'sit', clipId: 'clip.sit_floor' }];
    const list2 = scheduleFidgets({ seed: 5, liveliness: 1, horizon: 500, postures: sit, busy: [], clipFor: (d) => (d.id === 'sit_rub_knees' ? null : d.clips[0]!) });
    expect(list2.some((f) => f.fidget === 'sit_rub_knees' || f.fidget === 'sit_cross_legs')).toBe(false);
    const merged = withFidgets({ upper: [] }, list2.slice(0, 2));
    expect(merged?.upper?.length).toBe(Math.min(2, list2.length));
  });

  it('busy spans and the duck envelope', () => {
    const spans = busySpans({
      base: [{ id: 'a', clipId: 'clip.idle', start: 0, length: 5, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: true },
        { id: 'b', clipId: 'clip.react_jump_up', start: 10, length: 2, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: false }],
      upper: [{ id: 'life:1', clipId: 'clip.idle_rub_nose', start: 3, length: 2, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: false }],
    }, (id) => ({ kind: id === 'clip.idle' ? 'loop' : 'oneshot' }));
    expect(spans).toEqual([{ start: 10, end: 12 }]);
    expect(duckAt(spans, 5)).toBe(1);
    expect(duckAt(spans, 11)).toBe(0);
    expect(duckAt(spans, 9.85)).toBeCloseTo(0.5, 5);
  });

  it('cross-arms variants follow the chest and belly', () => {
    expect(crossArmsVariant({})).toBe(0);
    expect(crossArmsVariant({ chest: 0.8 })).toBe(1);
    expect(crossArmsVariant({ weight: 0.9, waist: 0.5 })).toBe(2);
  });
});

describe('gaze', () => {
  const rest: GazeState = { liveliness: 0.5, staring: false, talking: false, thinking: 0, embarrassed: 0 };

  it('saccades jump 2–4 times a second at rest, never closer than 0.1 s', () => {
    const times: number[] = [];
    for (let k = 0; k < 180; k++) times.push(saccadeTime(77, k));
    const rate = times.length / 60;
    expect(rate).toBeGreaterThanOrEqual(2);
    expect(rate).toBeLessThanOrEqual(4);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThan(0.1);
  });

  it('eyes lead a glance by about 100 ms and the head follows', () => {
    let g = null;
    for (let t = 0; t < 200 && !g; t += 5) g = glancesNear(4, t, rest).find((x) => Math.abs(x.yaw) > 10) ?? null;
    expect(g).not.toBeNull();
    const at = (t: number) => gazeAt(4, t, rest);
    const early = at(g!.start + 0.07);
    expect(Math.abs(early.head.yaw)).toBeLessThan(1e-6);
    expect(Math.sign(early.eyes.yaw)).toBe(Math.sign(g!.yaw));
    const late = at(g!.start + EYE_LEAD_S + 0.4);
    expect(Math.abs(late.head.yaw)).toBeGreaterThan(Math.abs(g!.yaw) * 0.3);
    // A big shift blinks.
    const blink = Math.max(...[0.02, 0.04, 0.06].map((d) => at(g!.start + d).blink));
    expect(blink).toBeGreaterThan(0.5);
  });

  it('attention ramps start with the eyes, convergence grows near', () => {
    expect(attentionRamp(1, 3, 1.05, 0)).toBeGreaterThan(attentionRamp(1, 3, 1.05, EYE_LEAD_S));
    expect(vergenceDeg(0.3)).toBeGreaterThan(5);
    expect(vergenceDeg(5)).toBeLessThan(0.5);
  });

  it('aversion: thinking looks up, embarrassed looks down', () => {
    const up = gazeAt(2, 10, { ...rest, thinking: 1 });
    const down = gazeAt(2, 10, { ...rest, embarrassed: 1 });
    expect(up.eyes.pitch + up.head.pitch).toBeLessThan(-4);
    expect(down.eyes.pitch + down.head.pitch).toBeGreaterThan(6);
  });
});

describe('blink-rate model', () => {
  const count = (state: typeof CALM_BLINKS): number => blinkStarts(31, 0, 1200, () => state).length / 1200;

  it('blinks about 17 a minute at rest, more while talking or nervous, fewer while staring', () => {
    const rest = count(CALM_BLINKS);
    expect(rest).toBeGreaterThan(REST_BLINK_RATE * 0.6);
    expect(rest).toBeLessThan(REST_BLINK_RATE * 1.2);
    expect(count({ ...CALM_BLINKS, talking: 1 })).toBeGreaterThan(rest);
    expect(count({ ...CALM_BLINKS, nervous: 1 })).toBeGreaterThan(rest);
    expect(count({ ...CALM_BLINKS, staring: 1 })).toBeLessThan(rest);
    expect(blinkRate({ ...CALM_BLINKS, talking: 1 })).toBeGreaterThan(blinkRate(CALM_BLINKS));
  });

  it('keeps the refractory gap; half and slow blinks exist', () => {
    const list = blinkStarts(8, 0, 600, () => ({ ...CALM_BLINKS, nervous: 1, relieved: 0.6 }));
    for (let i = 1; i < list.length; i++) expect(list[i]!.start - list[i - 1]!.start).toBeGreaterThanOrEqual(BLINK_REFRACTORY_S - 1e-9);
    expect(list.some((e) => e.peak < 0.7)).toBe(true);
    expect(list.some((e) => e.open > 0.1)).toBe(true);
    const e = list[0]!;
    expect(lifeBlinkAt(8, e.start + e.close + e.hold / 2, () => ({ ...CALM_BLINKS, nervous: 1, relieved: 0.6 }))).toBeCloseTo(e.peak, 5);
  });
});

describe('idle life layer', () => {
  it('is a pure function of time, empty without weight, and shifts weight while standing', () => {
    const a = idleLife({ seed: 4, t: 12.3, liveliness: 0.5, posture: 'stand', weight: 1 });
    expect(idleLife({ seed: 4, t: 12.3, liveliness: 0.5, posture: 'stand', weight: 1 })).toEqual(a);
    expect(idleLife({ seed: 4, t: 12.3, liveliness: 0.5, posture: 'stand', weight: 0 }).bones).toEqual([]);
    expect(a.bones.some(([b]) => b === 'pelvis')).toBe(true);
    let left = 0;
    let right = 0;
    for (let t = 0; t < 120; t += 0.5) {
      const s = weightSide(4, t, 0.5);
      expect(Math.abs(s)).toBeLessThanOrEqual(1);
      if (s > 0.3) left++;
      if (s < -0.3) right++;
    }
    expect(left).toBeGreaterThan(0);
    expect(right).toBeGreaterThan(0);
  });
});

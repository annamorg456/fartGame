// Follow-up #44: fart performance gestures chosen for the pose family and the seat (never a standing gesture forced onto
// a seated, kneeling, lying or boxed body), the clip's compatible bases as a guard, and the body kept inside the joints'
// range at large scales (soft joint gain, summed-offset limits, lying knee-ups that keep the foot down).
import { describe, expect, it } from 'vitest';
import { createFartEvent } from '../../particles/events.ts';
import type { SceneEvent } from '../timeline/model.ts';
import { PERF_CLIPS, performanceBlocks } from './blocks.ts';
import { bodyFrameAt, jointGain, limitOffsets, type PerfBody } from './body.ts';
import {
  actionGesture, afterGesture, EXIT_MARGIN, exitTiming, FULL_GESTURE_MIN, GESTURE_EXIT, gestureBlockWeight, HANDS_ON_SEAT_MIN_ROOM, MAX_EXIT_SPEED,
  seatTakesHands, suitsFromBases,
} from './gestures.ts';
import { performancePlan, poseFamily } from './plan.ts';
import { type Deg3, hipLift, kneeUp, lookBack, stylePoses } from './poses.ts';
import { performanceAt } from './rig.ts';
import { AFTERMATHS, FART_STYLES, type FartStyle, POSE_FAMILIES, type PoseFamily } from './styles.ts';

const fart = (o: Partial<SceneEvent> = {}): SceneEvent => ({ ...createFartEvent('e1', 2, { seed: 42 }), ...o });
const installed = (...ids: string[]) => ({ hasClip: (id: string) => ids.length === 0 || ids.includes(id), clipLength: () => 2.4 });
const LYING: readonly PoseFamily[] = ['lie_back', 'lie_front', 'lie_side'];

describe('gestures per pose family', () => {
  it('proud puts the hands on the hips standing only; seated keeps them on the thighs until the seated clip exists', () => {
    expect(actionGesture('proud', 'stand')?.clipId).toBe(PERF_CLIPS.handsOnHips);
    expect(actionGesture('proud', 'sit')?.clipId).toBe(PERF_CLIPS.sitProud);
    for (const family of ['kneel', 'box', ...LYING] as const) expect(actionGesture('proud', family)).toBeNull();
    // Without the seated clip installed no Upper block plays: the base (and the Fit's lap arms) keep the hands.
    const plan = performancePlan(fart({ performance: { style: 'proud', aftermath: 'none' } }), { family: 'sit', near: [], timelineDuration: 20 })!;
    expect(performanceBlocks(plan, installed(PERF_CLIPS.handsOnHips, PERF_CLIPS.fists)).upper).toBeUndefined();
  });

  it('surprised seated presses the hands on the seat only when it leaves room beside the hips', () => {
    expect(actionGesture('surprised', 'sit', 0.26)?.clipId).toBe(PERF_CLIPS.handsSeat);
    expect(actionGesture('surprised', 'sit', 0.22)?.clipId).toBe(PERF_CLIPS.handsSeat); // chairs
    expect(actionGesture('surprised', 'sit', 0.2)).toBeNull(); // the hollow box lids
    expect(actionGesture('surprised', 'sit', 0.18)).toBeNull(); // stools
    expect(actionGesture('surprised', 'sit', 0)).toBeNull(); // on another character
    expect(actionGesture('surprised', 'sit', null)?.clipId).toBe(PERF_CLIPS.handsSeat); // unknown seat
    expect(seatTakesHands(HANDS_ON_SEAT_MIN_ROOM)).toBe(true);
    expect(actionGesture('surprised', 'kneel')?.clipId).toBe(PERF_CLIPS.handsBackside);
    expect(actionGesture('surprised', 'box')).toBeNull();
  });

  it('lying and boxed bodies get no arm gestures; upright ones point, strain and cross their arms', () => {
    for (const style of FART_STYLES) for (const family of ['box', ...LYING] as const) expect(actionGesture(style, family, 0.3)).toBeNull();
    for (const after of AFTERMATHS) for (const family of ['box', ...LYING] as const) expect(afterGesture(after, family, PERF_CLIPS.crossArms)).toBeNull();
    for (const family of ['stand', 'sit', 'kneel'] as const) {
      expect(actionGesture('blame', family)?.clipId).toBe(PERF_CLIPS.point);
      expect(actionGesture('strained', family)?.clipId).toBe(PERF_CLIPS.fists);
      expect(afterGesture('smug', family, 'clip.idle_cross_arms_chest')?.clipId).toBe('clip.idle_cross_arms_chest');
      expect(afterGesture('waft', family, PERF_CLIPS.crossArms)?.clipId).toBe(PERF_CLIPS.waft);
    }
  });

  it('seated, the fan is a forward waft (behind a seated backside there is only the seat)', () => {
    expect(afterGesture('fan', 'sit', PERF_CLIPS.crossArms)?.clipId).toBe(PERF_CLIPS.waft);
    expect(afterGesture('fan', 'stand', PERF_CLIPS.crossArms)?.clipId).toBe(PERF_CLIPS.fan);
    expect(afterGesture('fan', 'kneel', PERF_CLIPS.crossArms)?.clipId).toBe(PERF_CLIPS.fan);
    expect(afterGesture('whistle', 'sit', PERF_CLIPS.crossArms)).toBeNull();
  });

  it('the seat room reaches the gesture through the block options', () => {
    const plan = performancePlan(fart({ performance: { style: 'surprised', aftermath: 'fan' } }), { family: 'sit', near: [], timelineDuration: 20 })!;
    const wide = performanceBlocks(plan, { ...installed(), seatRoom: 0.26 }).upper!.map((b) => b.clipId);
    expect(wide).toEqual([PERF_CLIPS.handsSeat, PERF_CLIPS.waft]);
    const lid = performanceBlocks(plan, { ...installed(), seatRoom: 0.2 }).upper!.map((b) => b.clipId);
    expect(lid).toEqual([PERF_CLIPS.waft]);
  });
});

describe('contact gestures and their way out', () => {
  const OWN: Record<string, number> = { [PERF_CLIPS.handsBehind]: 3.2, [PERF_CLIPS.fan]: 2.4, [PERF_CLIPS.handsBackside]: 3 };
  const opts = { hasClip: () => true, clipLength: (id: string) => OWN[id] ?? 2.4 };
  const whistle = (o: Partial<SceneEvent> = {}, timelineDuration = 20) =>
    performancePlan(fart({ presetId: 'silent-deadly', performance: { style: 'sneaky', aftermath: 'whistle' }, ...o }), { family: 'stand', near: [], timelineDuration })!;
  /** Clip seconds where a block's blend-out starts. */
  const blendOutAt = (b: { offset: number; length: number; blendOut: number; speed: number }): number => b.offset + (b.length - b.blendOut) * b.speed;

  it('the whistle plays the hands behind the back once (a loop starts at a random phase), with its way out', () => {
    for (const family of ['stand', 'kneel'] as const) {
      expect(afterGesture('whistle', family, PERF_CLIPS.crossArms)).toEqual({ clipId: PERF_CLIPS.handsBehind, loop: false, exit: GESTURE_EXIT.handsBehind, full: true });
      expect(afterGesture('fan', family, PERF_CLIPS.crossArms)).toMatchObject({ clipId: PERF_CLIPS.fan, exit: GESTURE_EXIT.fan, full: true });
      expect(actionGesture('surprised', family)).toMatchObject({ clipId: PERF_CLIPS.handsBackside, full: true });
    }
    // Gestures in front of the body still scale with the performance.
    expect(afterGesture('waft', 'stand', PERF_CLIPS.crossArms)?.full).toBeUndefined();
    expect(actionGesture('strained', 'stand')?.full).toBeUndefined();
  });

  it('a contact gesture plays at full weight or not at all', () => {
    expect(gestureBlockWeight({ full: true }, 0.82)).toBe(1);
    expect(gestureBlockWeight({ full: true }, FULL_GESTURE_MIN)).toBe(1);
    expect(gestureBlockWeight({ full: true }, 0.3)).toBeNull();
    expect(gestureBlockWeight({}, 0.3)).toBe(0.3);
    expect(gestureBlockWeight({}, 0.01)).toBeNull();
  });

  it('exitTiming: speed 1 when there is time, faster for a short beat, skipped when too short', () => {
    const exit = GESTURE_EXIT.handsBehind;
    // A long beat: speed 1, the blend-out starts with the hands beside the hips.
    for (const avail of [2.8, 3.07]) expect(exitTiming(avail, exit, 0.5, 0, 3.2)).toEqual({ length: avail, speed: 1, blendOut: 0.5 });
    // The usual aftermath beat (2.45-3.07 s) plays the whistle at most 18 % faster.
    for (const avail of [2.1, 2.45, 2.6]) {
      const t = exitTiming(avail, exit, 0.5, 0, 3.2)!;
      expect(t.speed).toBeLessThanOrEqual(avail >= 2.45 ? 1.18 : MAX_EXIT_SPEED);
      expect(blendOutAt({ offset: 0, ...t })).toBeGreaterThanOrEqual(exit + EXIT_MARGIN - 1e-6);
    }
    // Played to its own end, the clip's last part is its way out (the fan's hand comes back out by the hip).
    expect(exitTiming(3, GESTURE_EXIT.fan, 0.5, 0, 2.4)).toEqual({ length: 2.4, speed: 1, blendOut: 0.5 });
    const fan = exitTiming(2.2, GESTURE_EXIT.fan, 0.5, 0, 2.4)!;
    expect(fan.speed).toBeGreaterThan(1);
    expect(fan.length * fan.speed).toBeGreaterThanOrEqual(2.4 - 1e-6);
    // Too short to get the hands back out: no gesture.
    expect(exitTiming(1.2, exit, 0.5, 0, 3.2)).toBeNull();
  });

  it('exitTiming plans the clip at the posture rate the runtime plays one-shots at (a tired body: 0.85)', () => {
    const exit = GESTURE_EXIT.handsBehind;
    for (const avail of [2.45, 2.8, 3.07]) {
      const t = exitTiming(avail, exit, 0.5, 0, 3.2, 0.85)!;
      // Clip seconds at the blend-out start, as PoseController samples them (block speed × posture rate).
      expect((t.length - t.blendOut) * t.speed * 0.85).toBeGreaterThanOrEqual(exit + EXIT_MARGIN - 1e-6);
      // Never longer than the clip's own rest at that rate.
      expect(t.length * t.speed * 0.85).toBeLessThanOrEqual(3.2 + 1e-6);
    }
    // At rate 1 the plan is the old one.
    expect(exitTiming(2.8, exit, 0.5, 0, 3.2, 1)).toEqual(exitTiming(2.8, exit, 0.5, 0, 3.2));
  });

  it('the whistle block: not looped, full weight on a sneaky silent one, blend-out on the way out', () => {
    const plan = whistle();
    expect(plan.body.after).toBe('whistle');
    expect(plan.body.scale).toBeLessThan(1);
    const g = performanceBlocks(plan, opts).upper!.find((b) => b.clipId === PERF_CLIPS.handsBehind)!;
    expect(g.loop).toBe(false);
    expect(g.weight).toBe(1);
    expect(g.speed).toBeGreaterThanOrEqual(1);
    expect(g.speed).toBeLessThanOrEqual(1.18);
    expect(blendOutAt(g)).toBeGreaterThanOrEqual(GESTURE_EXIT.handsBehind + EXIT_MARGIN - 1e-6);
    expect(g.offset + g.length * g.speed).toBeLessThanOrEqual(3.2 + 1e-6);
  });

  it('a tiny performance skips the contact gesture (the face still whistles); the timeline end speeds it up or skips it', () => {
    const tiny = performanceBlocks(whistle({ performance: { style: 'sneaky', aftermath: 'whistle', amount: 0.3 } }), opts);
    expect(tiny.upper).toBeUndefined();
    expect(tiny.face?.some((b) => b.clipId.includes('mouthPucker'))).toBe(true);
    const full = whistle();
    const end = full.start + full.length;
    for (const cut of [0.4, 0.8, 1.6]) {
      const plan = whistle({}, end - cut);
      const g = performanceBlocks(plan, opts).upper?.find((b) => b.clipId === PERF_CLIPS.handsBehind);
      if (g) expect(blendOutAt(g)).toBeGreaterThanOrEqual(GESTURE_EXIT.handsBehind + EXIT_MARGIN - 1e-6);
    }
    expect(performanceBlocks(whistle({}, end - 1.6), opts).upper).toBeUndefined();
  });
});

describe('compatible bases guard', () => {
  const bases: Record<string, string[]> = {
    [PERF_CLIPS.handsOnHips]: ['stand', 'stacked'],
    [PERF_CLIPS.crossArms]: ['stand', 'stacked'],
    [PERF_CLIPS.fists]: ['stand', 'sit', 'kneel', 'stacked'],
  };
  const suits = suitsFromBases((id) => bases[id]);

  it('reads the posture of the family (box: nothing suits; an unknown clip suits)', () => {
    expect(suits(PERF_CLIPS.fists, 'sit')).toBe(true);
    expect(suits(PERF_CLIPS.crossArms, 'sit')).toBe(false);
    expect(suits(PERF_CLIPS.fists, 'box')).toBe(false);
    expect(suits('clip.unknown', 'kneel')).toBe(true);
  });

  it('skips a gesture whose clip does not claim the family', () => {
    const plan = performancePlan(fart({ performance: { style: 'strained', aftermath: 'smug' } }), { family: 'sit', near: [], timelineDuration: 20 })!;
    expect(performanceBlocks(plan, { ...installed(), suits }).upper!.map((b) => b.clipId)).toEqual([PERF_CLIPS.fists]);
    expect(performanceBlocks(plan, installed()).upper!.map((b) => b.clipId)).toEqual([PERF_CLIPS.fists, PERF_CLIPS.crossArms]);
  });

  it('the crouch inside a box is the box family even though it claims posture kneel', () => {
    expect(poseFamily({ posture: 'kneel', clipId: 'clip.crouch_inside' })).toBe('box');
    expect(poseFamily({ posture: 'kneel', clipId: 'clip.kneel' })).toBe('kneel');
  });
});

describe('body inside the joints\' range', () => {
  const frameAt = (style: FartStyle, family: PoseFamily, scale: number, side: 'l' | 'r' = 'l') => {
    const plan = performancePlan(fart({ performance: { style, aftermath: 'none' } }), { family, near: [], timelineDuration: 20 })!;
    const body: PerfBody = { ...plan.body, scale, side };
    return bodyFrameAt(body, body.phases[0] + Math.min(0.3, body.phases[1]));
  };
  const y = (f: { bones: Record<string, Deg3> }, bone: string): number => f.bones[bone]?.[1] ?? 0;

  it('scales linearly to 1 and softly beyond', () => {
    expect(jointGain(0.5)).toBeCloseTo(0.5, 9);
    expect(jointGain(1)).toBeCloseTo(1, 9);
    expect(jointGain(1.6)).toBeCloseTo(1.27, 9);
    expect(jointGain(2)).toBeCloseTo(1.45, 9);
    expect(jointGain(9)).toBeCloseTo(1.45, 9);
    const k1 = frameAt('proud', 'stand', 1);
    const k2 = frameAt('proud', 'stand', 2);
    const side = 'l';
    expect(k2.bones[`thigh_${side}`]![2] / k1.bones[`thigh_${side}`]![2]).toBeCloseTo(1.45, 6);
  });

  it('a look back stays within the neck\'s range at the largest scale', () => {
    for (const family of ['stand', 'sit', 'kneel'] as const) {
      const f = frameAt('surprised', family, 2);
      expect(Math.abs(y(f, 'neck_01') + y(f, 'head'))).toBeLessThanOrEqual(60);
    }
    const lb = lookBack('l').bones;
    expect(lb.neck_01![1] + lb.head![1]).toBe(40);
    // Face down the head already lies turned: it lifts instead of turning further.
    const front = frameAt('surprised', 'lie_front', 2);
    expect(y(front, 'neck_01') + y(front, 'head')).toBe(0);
    expect(front.bones.head![0]).toBeLessThan(0);
  });

  it('a knee raised lying on the back keeps the foot down: the knee bends twice the hip, the hip lift tips the legs', () => {
    const up = kneeUp('r').bones;
    expect(up.calf_r![0]).toBeCloseTo(-2 * up.thigh_r![0], 9);
    const lift = hipLift();
    expect(lift.bones.thigh_l![0]).toBeCloseTo((Math.asin(lift.pelvis[1] / 0.84) * 180) / Math.PI, 0);
    const f = frameAt('proud', 'lie_back', 2);
    expect(f.bones.calf_l![0]).toBeLessThan(120);
    // Lying, the surprised jolt moves the chest and head, never the body off the floor.
    const plan = performancePlan(fart({ performance: { style: 'surprised', aftermath: 'none' } }), { family: 'lie_back', near: [], timelineDuration: 20 })!;
    for (let x = 0; x < 0.4; x += 0.05) expect(bodyFrameAt(plan.body, plan.body.phases[0] + x).pelvis[1]).toBeCloseTo(0, 9);
  });

  it('kneeling strain hunches without dropping the pelvis', () => {
    const p = stylePoses('strained', 'kneel', 'l').action;
    expect(p.pelvis.map(Math.abs)).toEqual([0, 0, 0]);
    expect(p.bones.spine_01![0]).toBeGreaterThan(0);
  });

  it('summed offsets are limited per joint (overlapping performances)', () => {
    const bones = new Map<string, Deg3>([['neck_01', [0, 40, 0]], ['head', [0, 60, 0]], ['calf_l', [150, 0, 0]], ['thigh_r', [-130, 0, 0]]]);
    limitOffsets(bones);
    expect(bones.get('neck_01')![1] + bones.get('head')![1]).toBeCloseTo(60, 9);
    expect(bones.get('neck_01')![1] / bones.get('head')![1]).toBeCloseTo(40 / 60, 9);
    expect(bones.get('calf_l')![0]).toBe(120);
    expect(bones.get('thigh_r')![0]).toBe(-100);
    // Two surprised performances on top of each other at amount 2.
    const plan = performancePlan(fart({ performance: { style: 'surprised', amount: 2, aftermath: 'none' } }), { family: 'stand', near: [], timelineDuration: 20 })!;
    const block = performanceBlocks(plan, installed()).additive![0]!;
    const twice = performanceAt([block, { ...block, id: 'copy' }], plan.t + 0.3)!;
    const neck = (twice.bones.get('neck_01')?.[1] ?? 0) + (twice.bones.get('head')?.[1] ?? 0);
    expect(Math.abs(neck)).toBeLessThanOrEqual(60 + 1e-9);
  });

  it('every style and family stays finite and inside the limits at scale 2', () => {
    for (const style of FART_STYLES) for (const family of POSE_FAMILIES) {
      const f = frameAt(style, family, 2, 'r');
      for (const d of Object.values(f.bones)) for (const v of d) expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(y(f, 'neck_01') + y(f, 'head'))).toBeLessThanOrEqual(60);
      expect(f.bones.calf_l?.[0] ?? 0).toBeLessThanOrEqual(120);
      expect(f.bones.calf_r?.[0] ?? 0).toBeLessThanOrEqual(120);
    }
  });
});

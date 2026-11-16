// QR6 (SPEC §43.6): style choice, timing from the event shape, pose-family mapping, derived block generation and the
// procedural body frames of fart performances.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFartEvent } from '../../particles/events.ts';
import type { SceneEvent } from '../timeline/model.ts';
import { cleanEvent } from '../../document/commands/timeline/events.ts';
import { timelineSchema } from '../../document/timelineSchema.ts';
import { convertedEvents, editablePerformance, isPerformanceClip, PERF_CLIPS, performanceBlocks, withPerformances } from './blocks.ts';
import { bodyFrameAt, intensityAt, performanceLength } from './body.ts';
import { emissionOf, performancePlan, type PlanContext, poseFamily } from './plan.ts';
import { blockEnvelope, performanceAt } from './rig.ts';
import { autoStyle, chooseAftermath, FART_STYLES, performanceOf, POSE_FAMILIES, storedPerformance } from './styles.ts';

const fart = (o: Partial<SceneEvent> = {}): SceneEvent => ({ ...createFartEvent('e1', 2, { seed: 42 }), ...o });
const ctx = (o: Partial<PlanContext> = {}): PlanContext => ({ family: 'stand', near: [], timelineDuration: 20, ...o });
const allClips = { hasClip: () => true, clipLength: () => 2.4 };

describe('settings', () => {
  it('defaults when absent and stores only what differs', () => {
    expect(performanceOf({})).toEqual({ enabled: true, style: 'auto', amount: 1, take: 0, aftermath: 'auto' });
    expect(storedPerformance({ enabled: true, style: 'auto', amount: 1 })).toBeUndefined();
    expect(storedPerformance({ style: 'proud', amount: 1.5, take: 2 })).toEqual({ style: 'proud', amount: 1.5, take: 2 });
    expect(performanceOf({ performance: { amount: 9 } }).amount).toBe(2);
  });

  it('merges per event in the command (null resets)', () => {
    const base = fart({ performance: { style: 'proud' } });
    const next = cleanEvent(base, { performance: { amount: 0.5 } }, 30, 20);
    expect(next.performance).toEqual({ style: 'proud', amount: 0.5 });
    expect(cleanEvent(next, { performance: null }, 30, 20).performance).toBeUndefined();
    expect(cleanEvent(next, { performance: { enabled: false } }, 30, 20).performance).toEqual({ enabled: false, style: 'proud', amount: 0.5 });
  });

  it('round-trips through the timeline schema (settings and a converted body block)', () => {
    const plan = performancePlan(fart({ performance: { style: 'proud' } }), ctx())!;
    const layers = performanceBlocks(plan, allClips);
    const stored = editablePerformance(layers, (() => { let i = 0; return () => `b${i++}`; })());
    const body = stored.find((e) => e.layer === 'additive')!.block;
    const schema = timelineSchema(z.unknown());
    const parsed = schema.parse({
      duration: 20, fps: 30, loop: false,
      tracks: { c1: { events: [fart({ performance: { style: 'proud', take: 3 } })], layers: { additive: [body] } } },
    });
    expect(parsed.tracks.c1?.events?.[0]?.performance).toEqual({ style: 'proud', take: 3 });
    expect(parsed.tracks.c1?.layers?.additive?.[0]?.fartPerf?.body?.style).toBe('proud');
  });
});

describe('style choice', () => {
  const input = { presetId: 'fart-puff', gas: 1, curve: 'burst' as const, duration: 0.4, someoneNear: false, family: 'stand' as const, seed: 7, take: 0 };
  it('silent but deadly is sneaky; a big cloud proud or strained; a sputter strained; a small puff a squeaker', () => {
    expect(autoStyle({ ...input, presetId: 'silent-deadly' })).toBe('sneaky');
    for (let seed = 0; seed < 20; seed++) expect(['proud', 'strained']).toContain(autoStyle({ ...input, presetId: 'big-cloud', seed }));
    expect(autoStyle({ ...input, curve: 'sputter', duration: 2 })).toBe('strained');
    expect(autoStyle({ ...input, gas: 0.4 })).toBe('squeaker');
  });

  it('is deterministic, rerolls pick again, and lying on the front never blames', () => {
    expect(autoStyle(input)).toBe(autoStyle(input));
    const takes = new Set(Array.from({ length: 30 }, (_, take) => autoStyle({ ...input, someoneNear: true, take })));
    expect(takes.size).toBeGreaterThan(2);
    for (let take = 0; take < 30; take++) expect(autoStyle({ ...input, someoneNear: true, family: 'lie_front', take })).not.toBe('blame');
  });

  it('a chosen style wins; aftermaths fit the family', () => {
    expect(performancePlan(fart({ performance: { style: 'blame' } }), ctx())!.body.style).toBe('blame');
    expect(chooseAftermath('fan', 'proud', 'lie_back', { someoneNear: false, seed: 1, take: 0 })).not.toBe('fan');
    expect(chooseAftermath('none', 'proud', 'stand', { someoneNear: false, seed: 1, take: 0 })).toBeNull();
    for (let take = 0; take < 20; take++) expect(chooseAftermath('auto', 'proud', 'stand', { someoneNear: false, seed: 3, take })).not.toBe('waft');
  });
});

describe('timing from the event shape', () => {
  it('anticipates 0.2–0.5 s before the gas', () => {
    for (const style of FART_STYLES) {
      const plan = performancePlan(fart({ performance: { style } }), ctx())!;
      const a = plan.body.phases[0];
      expect(a).toBeGreaterThanOrEqual(0.2 - 1e-9);
      expect(a).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(plan.start + a).toBeCloseTo(2, 6);
    }
  });

  it('acts over the emission: a burst is short, a timed fart lasts its duration, a sputter carries its puffs', () => {
    expect(emissionOf(fart()).curve).toBe('burst');
    expect(emissionOf(fart()).duration).toBeLessThan(0.8);
    const timed = fart({ shape: { duration: 2.5 } });
    expect(emissionOf(timed).duration).toBeCloseTo(2.5, 3);
    const sputter = fart({ shape: { duration: 2, curve: 'sputter', sputterRate: 4 } });
    const e = emissionOf(sputter);
    expect(e.curve).toBe('sputter');
    expect(e.pulses?.length).toBe(8);
    for (const [c] of e.pulses ?? []) expect(c).toBeLessThanOrEqual(2);
    const plan = performancePlan(sputter, ctx({ family: 'stand' }))!;
    expect(plan.body.phases[1]).toBeCloseTo(2, 3);
    // The action follows the puffs: high on a pulse, low between two.
    const [p0, p1] = e.pulses!;
    const mid = (p0![0] + p1![0]) / 2;
    expect(intensityAt(plan.body, p0![0])).toBeGreaterThan(intensityAt(plan.body, mid) + 0.2);
  });

  it('starts at 0 at the timeline start and fits the timeline end', () => {
    const early = performancePlan(fart({ t: 0.1 }), ctx())!;
    expect(early.start).toBe(0);
    expect(early.body.phases[0]).toBeCloseTo(0.1, 6);
    const late = performancePlan(fart({ t: 19.5 }), ctx())!;
    expect(late.start + late.length).toBeLessThanOrEqual(20 + 1e-6);
    expect(performanceLength(late.body)).toBeCloseTo(late.length, 3);
  });

  it('grows with the strength and the amount; off removes it', () => {
    const small = performancePlan(fart({ performance: { style: 'proud' } }), ctx())!;
    const big = performancePlan(fart({ sizeScale: 3, presetId: 'big-cloud', performance: { style: 'proud' } }), ctx())!;
    expect(big.body.scale).toBeGreaterThan(small.body.scale);
    const half = performancePlan(fart({ performance: { style: 'proud', amount: 0.5 } }), ctx())!;
    expect(half.body.scale).toBeLessThan(small.body.scale);
    expect(performancePlan(fart({ performance: { enabled: false } }), ctx())).toBeNull();
  });
});

describe('pose families', () => {
  it('maps attachments, postures and clip ids', () => {
    expect(poseFamily({ attachment: 'sit-legs-dangling' })).toBe('sit');
    expect(poseFamily({ attachment: 'lay-back' })).toBe('lie_back');
    expect(poseFamily({ attachment: 'lay-front' })).toBe('lie_front');
    expect(poseFamily({ attachment: 'kneel' })).toBe('kneel');
    expect(poseFamily({ attachment: 'crouch-inside' })).toBe('box');
    expect(poseFamily({ attachment: 'stand-on' })).toBe('stand');
    expect(poseFamily({ posture: 'lie_side' })).toBe('lie_side');
    expect(poseFamily({ posture: 'stacked' })).toBe('stand');
    expect(poseFamily({ clipId: 'clip.sit_couch' })).toBe('sit');
    expect(poseFamily({ clipId: 'clip.lie_back' })).toBe('lie_back');
    expect(poseFamily({ clipId: 'clip.idle_breathing' })).toBe('stand');
  });

  it('standing proud lifts a leg, seated lifts a cheek, lying raises a knee, sneaky freezes and darts the eyes', () => {
    const at = (style: (typeof FART_STYLES)[number], family: (typeof POSE_FAMILIES)[number]) => {
      const plan = performancePlan(fart({ performance: { style } }), ctx({ family }))!;
      return { plan, f: bodyFrameAt(plan.body, plan.body.phases[0] + Math.min(0.3, plan.body.phases[1])) };
    };
    const proud = at('proud', 'stand');
    const side = proud.plan.body.side;
    const thigh = proud.f.bones[`thigh_${side}`]!;
    if (proud.plan.body.legBack) expect(thigh[0]).toBeGreaterThan(10);
    else expect(Math.abs(thigh[2])).toBeGreaterThan(15);
    expect(proud.f.free[side]).toBeGreaterThan(0.9);
    const seated = at('proud', 'sit');
    expect(Math.abs(seated.f.bones.pelvis![2])).toBeGreaterThan(8);
    const lying = at('proud', 'lie_back');
    expect(lying.f.bones[`thigh_${lying.plan.body.side}`]![0]).toBeLessThan(-30);
    const sneaky = at('sneaky', 'stand');
    expect(Math.abs(sneaky.f.eyes[0])).toBeGreaterThan(5);
    // Every style and family gives finite offsets.
    for (const style of FART_STYLES) for (const family of POSE_FAMILIES) {
      const { f } = at(style, family);
      for (const d of Object.values(f.bones)) for (const v of d) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('is zero before it starts and settles into the aftermath', () => {
    const plan = performancePlan(fart({ performance: { style: 'relieved', aftermath: 'smug' } }), ctx())!;
    const before = bodyFrameAt(plan.body, -0.1);
    expect(Object.keys(before.bones)).toHaveLength(0);
    const [a, d, r] = plan.body.phases;
    const after = bodyFrameAt(plan.body, a + d + r + 1);
    expect(after.bones.spine_03![0]).toBeLessThan(0); // smug: chest up
  });
});

describe('derived blocks', () => {
  it('puts the body on the Additive row, gestures on Upper and the face on the Face row', () => {
    const plan = performancePlan(fart({ performance: { style: 'proud', aftermath: 'smug' } }), ctx())!;
    const layers = performanceBlocks(plan, allClips);
    const body = layers.additive![0]!;
    expect(isPerformanceClip(body.clipId)).toBe(true);
    expect(body.start).toBeCloseTo(plan.start, 6);
    expect(body.fartPerf?.body?.style).toBe('proud');
    expect(layers.upper?.map((b) => b.clipId)).toEqual([PERF_CLIPS.handsOnHips, PERF_CLIPS.crossArms]);
    expect(layers.face?.some((b) => b.clipId === 'face.expr_smile')).toBe(true);
    expect([...Object.values(layers)].flat().every((b) => b.fartPerf?.eventId === 'e1')).toBe(true);
  });

  it('skips gestures whose clip is missing', () => {
    const plan = performancePlan(fart({ performance: { style: 'strained' } }), ctx())!;
    const layers = performanceBlocks(plan, { hasClip: () => false, clipLength: () => null });
    expect(layers.upper).toBeUndefined();
    expect(layers.additive).toHaveLength(1);
  });

  it('converts to editable blocks that keep the derived ones away', () => {
    const plan = performancePlan(fart(), ctx())!;
    const layers = performanceBlocks(plan, allClips);
    let n = 0;
    const stored = editablePerformance(layers, () => `s${n++}`);
    expect(stored.every((e) => !e.block.id.startsWith('fp~'))).toBe(true);
    const merged = withPerformances({}, Object.fromEntries(stored.map((e) => [e.layer, [e.block]])));
    expect(convertedEvents(merged).has('e1')).toBe(true);
    expect(convertedEvents(layers).size).toBe(0);
  });

  it('the rig sums the active body blocks with their envelopes', () => {
    const plan = performancePlan(fart({ performance: { style: 'proud' } }), ctx())!;
    const body = performanceBlocks(plan, allClips).additive![0]!;
    expect(blockEnvelope(body, plan.start - 0.1)).toBe(0);
    expect(performanceAt([body], plan.start - 0.1)).toBeNull();
    const mid = performanceAt([body], plan.t + 0.2)!;
    expect(mid.weight).toBeCloseTo(1, 6);
    expect(mid.bones.size).toBeGreaterThan(3);
    expect(blockEnvelope(body, plan.start + plan.length - 0.01)).toBeLessThan(0.1);
  });
});

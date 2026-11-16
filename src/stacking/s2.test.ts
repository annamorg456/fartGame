// S2: stack height (§29.6), presets (§29.2), reorder and removal re-snap.
import { describe, expect, it } from 'vitest';
import { type Attachment, type AttachmentPose, createAttachment } from '../interaction/attachment/model.ts';
import { ceilingLimit, overCeiling, roomCeilingHeight } from '../rooms/ceiling.ts';
import type { StackAnchor } from './anchors.ts';
import { estimateStackTop, headTop, poseMetrics, supportFor } from './ceiling.ts';
import { estimateChain, mainChain, planConvertTop, planStackPreset, seededRandom, type StackPresetId } from './presets.ts';
import { planRemoval, planSwap, settleWeight, type StackCatalog, type StackView, StackWork, validChanges } from './reorder.ts';

const a = (id: string, poses: string[], f: number, m: number): StackAnchor => ({
  id, bone: 'spine_02', offset: [0, 0, 0], rotation: [0, 0, 0, 1], poses, supportHeight: { female: f, male: m }, radius: 0.25,
});

// The B9 clip anchors (manifest values).
const ANCHORS: Record<string, StackAnchor[]> = {
  'clip.lie_back': [a('belly', ['lay-front', 'sit'], 0.185, 0.198), a('chest', ['lay-back', 'lay-front'], 0.229, 0.209)],
  'clip.lay_front': [a('back', ['lay-front', 'sit'], 0.274, 0.273), a('lower_back', ['sit'], 0.285, 0.272)],
  'clip.sit_couch': [a('lap', ['sit'], 0.55, 0.602), a('shoulders', ['sit'], 1.052, 1.131)],
  'clip.stand_neutral': [a('shoulders', ['sit'], 1.408, 1.535), a('piggyback', ['sit'], 1.047, 1.155)],
  'clip.kneel': [a('back', ['sit', 'lay-front'], 0.645, 0.692)],
};
const FAMILY: Record<string, AttachmentPose> = {
  'clip.lie_back': 'lay-back', 'clip.lay_front': 'lay-front', 'clip.sit_couch': 'sit', 'clip.kneel': 'kneel', 'clip.lie_side': 'lay-side',
};
const catalog: StackCatalog = {
  anchors: (clipId) => ANCHORS[clipId === 'clip.idle_breathing' ? 'clip.stand_neutral' : clipId] ?? [],
  clip: (pose) => Object.entries(FAMILY).find(([, f]) => f === pose)?.[0] ?? null,
  has: (clipId) => clipId in FAMILY || clipId === 'clip.idle_breathing' || clipId === 'clip.stand_neutral',
  family: (clipId) => FAMILY[clipId] ?? null,
};

type E = StackView['entities'][string];
const char = (attachment: Attachment | null, clipId: string, sex: 'female' | 'male' = 'female'): E => ({
  kind: 'character', attachment: attachment ? { ...attachment, clipId } : null, pose: { clipId }, source: { sex },
  transform: { position: [1, 0, 2], rotationDeg: [0, 30, 0] },
});
const on = (id: string, anchor: string, pose: AttachmentPose): Attachment => createAttachment({ type: 'character', id }, pose, undefined, anchor);

/** A shoulder tower: A stands, B on A, C on B, D on C (all sitting on shoulders). */
function tower(): StackView {
  return {
    entities: {
      A: char(null, 'clip.idle_breathing'),
      B: char(on('A', 'shoulders', 'sit'), 'clip.sit_couch'),
      C: char(on('B', 'shoulders', 'sit'), 'clip.sit_couch', 'male'),
      D: char(on('C', 'shoulders', 'sit'), 'clip.sit_couch'),
    },
  };
}

/** A bed pile: A lies on the bed, B face down on A's belly, C on B's back. */
function pile(): StackView {
  const bed = createAttachment({ type: 'object', id: 'bed' }, 'lay-back', undefined, 'lie_left');
  return {
    entities: {
      bed: { kind: 'prop' },
      A: char(bed, 'clip.lie_back'),
      B: char(on('A', 'belly', 'lay-front'), 'clip.lay_front'),
      C: char(on('B', 'back', 'lay-front'), 'clip.lay_front'),
    },
  };
}

describe('stack height (§29.6)', () => {
  it('estimates a 6-person bed pile at about 2 m, under a 2.7 m ceiling', () => {
    const levels = [
      { pose: 'lay-back' as const, sex: 'female' as const },
      { pose: 'lay-front' as const, sex: 'female' as const, support: 0.185 },
      ...[0, 1, 2, 3].map(() => ({ pose: 'lay-front' as const, sex: 'female' as const, support: 0.274 })),
    ];
    const { top, heads } = estimateStackTop(0.58, levels);
    expect(heads).toHaveLength(6);
    expect(top).toBeGreaterThan(1.85);
    expect(top).toBeLessThan(2.2);
    expect(overCeiling(top, 2.7)).toBe(false);
  });

  it('warns for a shoulder tower from the third person', () => {
    const levels = [
      { pose: 'stand' as const, sex: 'female' as const },
      { pose: 'sit' as const, sex: 'female' as const, support: 1.408 },
      { pose: 'sit' as const, sex: 'female' as const, support: 1.052 },
    ];
    const { heads } = estimateStackTop(0, levels);
    expect(overCeiling(heads[1]!, 2.7)).toBe(false);
    expect(overCeiling(heads[2]!, 2.7)).toBe(true);
  });

  it('scales with body height and handles the ceiling margin', () => {
    expect(poseMetrics('stand', 'male', 1.1).head).toBeCloseTo(1.958);
    expect(supportFor({ male: 0.3 }, 'female')).toBe(0.3);
    expect(ceilingLimit(2.7)).toBeCloseTo(2.65);
    expect(ceilingLimit(null)).toBe(Infinity);
    expect(overCeiling(2.66, 2.7)).toBe(true);
    expect(overCeiling(2.64, 2.7)).toBe(false);
    expect(roomCeilingHeight({ size: { height: 2.6 } })).toBe(2.6);
    expect(roomCeilingHeight({})).toBe(2.7);
    expect(roomCeilingHeight(null)).toBeNull();
  });

  it('reads the head top from the head capsule', () => {
    expect(headTop([{ id: 'head', a: [0, 1.5, 0], b: [0, 1.6, 0], radius: 0.1 }])).toBeCloseTo(1.7);
    expect(headTop([])).toBeNull();
  });
});

describe('stack presets (§29.2)', () => {
  const members = (n: number) => Array.from({ length: n }, (_, i) => ({ sex: (i % 2 ? 'male' : 'female') as 'female' | 'male' }));
  const cases: Array<[StackPresetId, string, string]> = [
    ['pile-bed', 'clip.lie_back', 'lay-front'],
    ['dogpile', 'clip.lay_front', 'lay-front'],
    ['lap-tower', 'clip.sit_couch', 'sit'],
    ['shoulder-tower', 'clip.idle_breathing', 'sit'],
  ];
  for (const [preset, baseClip, pose] of cases) {
    it(`${preset} builds every level`, () => {
      const plan = planStackPreset({ preset, seed: 7, members: members(5), baseClip, catalog, baseRoot: 0 });
      expect(plan.levels).toHaveLength(4);
      expect(plan.levels.every((l) => l.pose === pose)).toBe(true);
    });
  }

  it('pile on bed alternates ±25°', () => {
    const plan = planStackPreset({ preset: 'pile-bed', seed: 1, members: members(4), baseClip: 'clip.lie_back', catalog, baseRoot: 0.58 });
    expect(plan.levels[0]!.anchor).toBe('belly');
    expect(plan.levels[1]!.anchor).toBe('back');
    expect(Math.sign(plan.levels[0]!.yawDeg)).toBe(-Math.sign(plan.levels[1]!.yawDeg));
    expect(plan.top).toBeLessThan(2.65);
  });

  it('couch pile ends with the top one lying across', () => {
    const plan = planStackPreset({ preset: 'couch-pile', seed: 3, members: members(4), baseClip: 'clip.sit_couch', catalog });
    expect(plan.levels.map((l) => l.pose)).toEqual(['sit', 'sit', 'lay-front']);
    expect(Math.abs(plan.levels[2]!.yawDeg)).toBeGreaterThan(70);
  });

  it('chaos is seeded and stays under the limit', () => {
    const input = { preset: 'chaos' as const, members: members(6), baseClip: 'clip.lie_back', catalog, baseRoot: 0.5, limit: 2.65 };
    const one = planStackPreset({ ...input, seed: 11 });
    expect(planStackPreset({ ...input, seed: 11 })).toEqual(one);
    const seen = new Set<string>();
    for (let seed = 1; seed < 12; seed++) {
      const plan = planStackPreset({ ...input, seed });
      expect(plan.top).toBeLessThanOrEqual(2.65);
      seen.add(JSON.stringify(plan.levels.map((l) => [l.anchor, l.pose])));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('seededRandom is deterministic', () => {
    const r1 = seededRandom(5);
    const r2 = seededRandom(5);
    expect([r1(), r1()]).toEqual([r2(), r2()]);
  });
});

describe('reorder and removal', () => {
  it('swapping two tower levels keeps the shape and re-snaps above', () => {
    const work = planSwap(tower(), catalog, 'B', 'C')!;
    const changes = work.changes();
    const byId = Object.fromEntries(changes.map((c) => [c.id, c]));
    expect(byId.C?.attachment?.target).toEqual({ type: 'character', id: 'A' });
    expect(byId.B?.attachment?.target).toEqual({ type: 'character', id: 'C' });
    expect(byId.D?.attachment?.target).toEqual({ type: 'character', id: 'B' });
    expect(validChanges(tower(), changes)).toBe(true);
  });

  it('swapping the base hands over the free-standing spot', () => {
    const changes = planSwap(tower(), catalog, 'A', 'B')!.changes();
    const b = changes.find((c) => c.id === 'B')!;
    expect(b.attachment).toBeNull();
    expect(b.position).toEqual([1, 0, 2]);
    expect(changes.find((c) => c.id === 'A')?.attachment?.target).toEqual({ type: 'character', id: 'B' });
  });

  it('removing a middle character re-snaps the one above onto the one below', () => {
    const changes = planRemoval(tower(), catalog, ['B']).changes();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ id: 'C', attachment: { target: { type: 'character', id: 'A' }, anchor: 'shoulders', pose: 'sit' } });
  });

  it('removing the base of a bed pile puts the next one on the bed', () => {
    const view = pile();
    const changes = planRemoval(view, catalog, ['A']).changes();
    const b = changes.find((c) => c.id === 'B')!;
    expect(b.attachment).toMatchObject({ target: { type: 'object', id: 'bed' }, anchor: 'lie_left', pose: 'lay-back' });
    // B lies on its back now: C moves from its back to its belly.
    expect(changes.find((c) => c.id === 'C')?.attachment).toMatchObject({ target: { type: 'character', id: 'B' }, anchor: 'belly' });
  });

  it('settle eases from 0 to 1 over 0.3 s', () => {
    expect(settleWeight(0)).toBe(0);
    expect(settleWeight(0.15)).toBeCloseTo(0.5);
    expect(settleWeight(1)).toBe(1);
  });
});

describe('convert top to lying', () => {
  it('lays the top of a shoulder tower down until it fits', () => {
    const view = tower();
    const work = new StackWork(view, catalog);
    expect(mainChain(work, 'A')).toEqual(['A', 'B', 'C', 'D']);
    expect(estimateChain(work, ['A', 'B', 'C', 'D'], 0)).toBeGreaterThan(2.65);
    const plan = planConvertTop(view, catalog, 'A', 2.65, 0)!;
    expect(plan.fits).toBe(true);
    expect(plan.converted).toBeGreaterThanOrEqual(1);
    const changes = plan.work.changes();
    expect(changes.every((c) => c.attachment?.pose === 'lay-front')).toBe(true);
    expect(validChanges(view, changes)).toBe(true);
  });
});

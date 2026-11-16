// BL2: bed actions as linked blocks (SPEC §28.4): attachment and blanket overlay, end states, block moves, adaptation.
import { describe, expect, it } from 'vitest';
import { evaluateDoc } from '../animation/timeline/evaluate.ts';
import { placeBedAction } from '../document/commands/bedAction.ts';
import { addEntity } from '../document/commands/entities.ts';
import { shiftBlocks } from '../document/commands/timeline/blocks.ts';
import { createBlanket, createCharacter, createEmptyDocument, createProp } from '../document/factory.ts';
import { createDocStore } from '../document/store.ts';
import type { Capsule } from '../character/proxy/capsules.ts';
import { bedAdaptation, MATTRESS_SINK } from './bedAdapt.ts';
import { BED_ACTIONS, bedActionBlock, bedActionOfClip, findBedAction, windowWeight } from './bedActions.ts';
import { bedStateAt, linkedBedBlocks, sampleBedTrack } from './bedOverlay.ts';
import { Heightfield } from './heightfield.ts';
import { bedSupport, blanketSupport, couchSupport } from './model.ts';
import { evalPoint, prepareShape } from './shape.ts';

function setup(cover = 0.85) {
  const docs = createDocStore(createEmptyDocument('T', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createProp('bed', 'furniture.bed_double', 'Bed') });
  docs.dispatch(addEntity, { entity: createCharacter('c', 'female', 'Woman', [1.4, 0, 0]) });
  const blanket = { ...createBlanket('bl', 'bed', 'Blanket'), cover };
  return { docs, doc: () => docs.store.getState().doc, blanket };
}

const at = (d: ReturnType<ReturnType<typeof setup>['doc']>, t: number) => evaluateDoc(d, t).entities;

describe('bed action definitions', () => {
  it('cover both sides, both endings, get out and jump out, each with its own clip', () => {
    expect(BED_ACTIONS).toHaveLength(8);
    expect(new Set(BED_ACTIONS.map((a) => a.clipId)).size).toBe(8);
    for (const a of BED_ACTIONS) {
      expect(bedActionOfClip(a.clipId)).toBe(a);
      expect(a.anchor).toBe(a.side === 'l' ? 'get_in_l' : 'get_in_r');
      expect(a.blanketTracks.cover[0]?.value).toBe('start');
      expect(a.blanketTracks.sideLift[0]?.value).toBe('start');
    }
    expect(findBedAction('get_in', 'r', 'side').clipId).toBe('clip.bed_get_in_r_side');
    expect(findBedAction('jump_out', 'l').after.yaw).toBe(180);
  });

  it('pulls the blanket from 0.3 up to 0.9 at the end of getting in, from the start value', () => {
    const a = findBedAction('get_in', 'l', 'back');
    expect(sampleBedTrack(a.blanketTracks.cover, 0, 0.85)).toBeCloseTo(0.85);
    expect(sampleBedTrack(a.blanketTracks.cover, 2, 0.85)).toBeCloseTo(0.3);
    expect(sampleBedTrack(a.blanketTracks.cover, a.duration, 0.85)).toBeCloseTo(0.9);
    expect(sampleBedTrack(a.blanketTracks.sideLift, 2, 0)).toBeCloseTo(1);
    expect(sampleBedTrack(a.blanketTracks.sideLift, a.duration, 0)).toBeCloseTo(0);
  });

  it('weights adaptation windows as trapezoids', () => {
    expect(windowWeight([1, 2, 3, 4], 0.5)).toBe(0);
    expect(windowWeight([1, 2, 3, 4], 1.5)).toBeCloseTo(0.5);
    expect(windowWeight([1, 2, 3, 4], 2.5)).toBe(1);
    expect(windowWeight([1, 2, 3, 4], 4)).toBe(0);
  });
});

describe('bed action blocks (overlay)', () => {
  it('places one linked Base block, adds the missing blanket and stretches the timeline (one undo step)', () => {
    const { docs, doc, blanket } = setup();
    const action = findBedAction('get_in', 'l', 'back');
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(action, 'bl', 1, 'b1'), blanket });
    const base = doc().timeline.tracks.c?.layers?.base ?? [];
    expect(base).toHaveLength(1);
    expect(base[0]?.linked).toEqual({ blanketId: 'bl' });
    expect(doc().entities.bl?.kind).toBe('blanket');
    expect(doc().timeline.duration).toBeGreaterThanOrEqual(1 + action.duration);
    expect(linkedBedBlocks(doc())).toHaveLength(1);
    docs.undo();
    expect(doc().entities.bl).toBeUndefined();
    expect(doc().timeline.tracks.c?.layers?.base ?? []).toHaveLength(0);
  });

  it('snaps the character to the side anchor for the action and keeps it in bed afterwards', () => {
    const { docs, doc, blanket } = setup();
    const action = findBedAction('get_in', 'l', 'back');
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(action, 'bl', 1, 'b1'), blanket });
    const before = at(doc(), 0.5).c;
    expect(before?.kind === 'character' && before.attachment).toBe(null);
    const during = at(doc(), 2).c;
    if (during?.kind !== 'character') throw new Error('character');
    expect(during.attachment).toMatchObject({ target: { type: 'object', id: 'bed' }, anchor: 'get_in_l', pose: 'stand-on', followTarget: true });
    expect(during.pose.clipId).toBe(action.after.clipId);
    const early = at(doc(), 1.1).c;
    expect(early?.kind === 'character' && early.pose.clipId).not.toBe(action.after.clipId); // still blending in
    const after = at(doc(), 1 + action.duration + 2).c;
    if (after?.kind !== 'character') throw new Error('character');
    expect(after.attachment?.anchor).toBe('get_in_l');
    expect(after.pose.clipId).toBe('clip.bed_lie_l_back');
    expect(bedStateAt(doc(), 'c', 20)?.local).toBeCloseTo(action.duration);
  });

  it('drives the blanket inside the action and holds the end state after it', () => {
    const { docs, doc, blanket } = setup(0.85);
    const action = findBedAction('get_in', 'l', 'back');
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(action, 'bl', 1, 'b1'), blanket });
    const value = (t: number, key: 'cover' | 'sideLiftL' | 'sideLiftR') => {
      const e = at(doc(), t).bl;
      return e?.kind === 'blanket' ? e[key] : NaN;
    };
    expect(value(0.5, 'cover')).toBeCloseTo(0.85);
    expect(value(1 + 2, 'cover')).toBeCloseTo(0.3);
    expect(value(1 + 2, 'sideLiftL')).toBeCloseTo(1);
    expect(value(1 + 2, 'sideLiftR')).toBeCloseTo(0);
    expect(value(1 + action.duration + 1, 'cover')).toBeCloseTo(0.9);
    expect(value(1 + action.duration + 1, 'sideLiftL')).toBeCloseTo(0);
  });

  it('moves the attachment and the blanket animation with the block', () => {
    const { docs, doc, blanket } = setup(0.85);
    const action = findBedAction('get_in', 'l', 'back');
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(action, 'bl', 1, 'b1'), blanket });
    docs.dispatch(shiftBlocks, { refs: [{ id: 'c', blockId: 'b1' }], delta: 2 });
    const c = at(doc(), 2).c;
    expect(c?.kind === 'character' && c.attachment).toBe(null);
    const bl = at(doc(), 3 + 2).bl;
    expect(bl?.kind === 'blanket' && bl.cover).toBeCloseTo(0.3);
  });

  it('chains get in and get out: the blanket starts from where getting in left it', () => {
    const { docs, doc, blanket } = setup(0.85);
    const getIn = findBedAction('get_in', 'l', 'back');
    const getOut = findBedAction('get_out', 'l');
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(getIn, 'bl', 0, 'b1'), blanket });
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(getOut, 'bl', 9, 'b2') });
    const bl = (t: number) => {
      const e = at(doc(), t).bl;
      return e?.kind === 'blanket' ? e.cover : NaN;
    };
    expect(bl(9.1)).toBeCloseTo(0.9);
    expect(bl(9 + getOut.duration + 0.5)).toBeCloseTo(0.3);
    const c = at(doc(), 9 + getOut.duration + 0.5).c;
    if (c?.kind !== 'character') throw new Error('character');
    expect(c.pose.clipId).toBe('clip.stand_neutral');
    expect(c.attachment?.rotationDeg.yaw).toBe(180);
  });

  it('lets a later explicit attachment key win over the end state', () => {
    const { docs, doc, blanket } = setup();
    const action = findBedAction('jump_out', 'r');
    docs.dispatch(placeBedAction, { characterId: 'c', block: bedActionBlock(action, 'bl', 0, 'b1'), blanket });
    const d = structuredClone(doc());
    d.timeline.tracks.c!.attachKeys = [{ t: 4, easing: 'linear', value: { attachment: null, clipId: 'clip.stand_relaxed', transform: { position: [3, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] } } }];
    const c = evaluateDoc(d, 5).entities.c;
    if (c?.kind !== 'character') throw new Error('character');
    expect(c.attachment).toBe(null);
    expect(bedStateAt(d, 'c', 5)).toBe(null);
    expect(bedStateAt(d, 'c', 3)?.entry.action.id).toBe('jump_out_r');
  });
});

describe('bed adaptation', () => {
  const support = bedSupport('furniture.bed_double');
  const cap = (id: string, a: [number, number, number], b: [number, number, number], radius: number): Capsule => ({ id, a, b, radius });
  // Lying on the left half on the back, head toward −Z.
  const body = (dy: number, dz: number): Capsule[] => [
    cap('pelvis', [0.3, 0.66 + dy, 0.05 + dz], [0.46, 0.66 + dy, 0.05 + dz], 0.13),
    cap('spine', [0.38, 0.67 + dy, -0.05 + dz], [0.38, 0.68 + dy, -0.25 + dz], 0.12),
    cap('chest', [0.38, 0.68 + dy, -0.25 + dz], [0.38, 0.7 + dy, -0.5 + dz], 0.13),
    cap('head', [0.38, 0.72 + dy, -0.55 + dz], [0.38, 0.73 + dy, -0.75 + dz], 0.1),
  ];

  it('rests the torso on the mattress whether the body floats or sinks', () => {
    for (const dy of [0.08, -0.06]) {
      const r = bedAdaptation({ capsules: body(dy, 0), support, weights: { pelvis: 1, pillow: 0 } });
      const lowest = Math.min(...body(dy, 0).slice(0, 3).map((c) => Math.min(c.a[1], c.b[1]) - c.radius));
      expect(lowest + r.lift).toBeCloseTo(support.top - MATTRESS_SINK, 6);
    }
    expect(bedAdaptation({ capsules: body(0.08, 0), support, weights: { pelvis: 0, pillow: 0 } }).lift).toBe(0);
  });

  it('slides a short body up to the pillows and raises the head onto them', () => {
    const r = bedAdaptation({ capsules: body(0, 0.35), support, weights: { pelvis: 1, pillow: 1 } });
    expect(r.shiftZ).toBeLessThan(0);
    const headZ = (-0.55 - 0.75) / 2 + 0.35 + r.shiftZ;
    expect(headZ).toBeLessThanOrEqual(support.pillowArea.maxZ);
    expect(r.headLift).toBeGreaterThan(0);
    const settled = bedAdaptation({ capsules: body(0, 0), support, weights: { pelvis: 1, pillow: 1 } });
    expect(settled.shiftZ).toBeCloseTo(0);
  });
});

describe('couch throw (SPEC §28.5)', () => {
  const seat = (x: number) => ({ type: 'sit', position: [x, 0.45, 0.08], surfaceHeight: 0.45, backrest: { offset: 0.17 } });
  const couch = couchSupport([2.1, 0.861, 0.92], [seat(-0.587), seat(0), seat(0.587)]);
  const shape = (cover: number) => prepareShape({ cover, fold: 0.6, sideLiftL: 0, sideLiftR: 0, wrinkle: 0, seed: 1 }, couch);
  const point = (cover: number, a: number, field: Heightfield | null = null): number[] => {
    const out = [0, 0, 0];
    evalPoint(shape(cover), a, 0, field, out);
    return out;
  };

  it('lies on the seat from the backrest to the front edge, measured from the seat anchors', () => {
    expect(couch.kind).toBe('couch');
    expect(couch.top).toBeCloseTo(0.45);
    expect(couch.coverHeadZ).toBeCloseTo(-0.07);
    expect(couch.centerZ + couch.length / 2).toBeCloseTo(0.46);
    expect(blanketSupport({ id: 'furniture.couch_3seat', tags: ['couch', 'sofa', 'seat'], dimensions: [2.1, 0.861, 0.92] })?.kind).toBe('couch');
    expect(blanketSupport({ id: 'furniture.bed_double', tags: ['bed'] })?.kind).toBeUndefined();
    expect(blanketSupport({ id: 'x', tags: ['table'] })).toBeNull();
  });

  it('cover 1 spreads it up to the backrest; cover 0 folds it up near the front edge', () => {
    const spread = point(1, 0);
    expect(spread[2]).toBeCloseTo(couch.coverHeadZ, 3);
    expect(spread[1]).toBeCloseTo(couch.top + couch.thickness / 2, 3);
    const folded = point(0, 0.02);
    expect(folded[2]).toBeGreaterThan(0.25);
  });

  it('rests on the thighs of a seated body when pulled over the legs', () => {
    const field = new Heightfield(couch);
    field.build([{ a: [0.1, 0.55, 0.05], b: [0.1, 0.55, 0.42], radius: 0.08 }]);
    const out = [0, 0, 0];
    const c = shape(1);
    // Over the thigh, part way along the cloth from the head hem.
    evalPoint(c, 0.3, 0.1, field, out);
    expect(out[1]).toBeGreaterThan(0.55 + 0.08);
  });
});

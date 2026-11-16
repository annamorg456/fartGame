import { describe, expect, it } from 'vitest';
import { setLeash, setLeashKeys } from '../../../document/commands/leash.ts';
import { addEntity, removeEntities } from '../../../document/commands/entities.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../../document/factory.ts';
import { parseProject, serializeProject } from '../../../document/serialize.ts';
import { createDocStore } from '../../../document/store.ts';
import type { PropEntity, SceneDoc } from '../../../document/types.ts';
import { polylineLength } from '../gasMask/hose.ts';
import type { HoseEndKey, Vec3 } from '../gasMask/model.ts';
import { defaultPrank, isHeldKind, isTriggerKind, prankDef, prankKindOfAsset } from '../model.ts';
import {
  cleanLeashKeys, DEFAULT_LEASH_LENGTH, DEFAULT_LEASH_LINK, defaultLeash, handTarget, holdingHands, LEASH_LENGTH_RANGE, LEASH_LINK_RANGE,
  LEASH_MOVE, leashGripHands, sampleHandle, withHandleKey,
} from './model.ts';
import { cuffCenter, CUFF_ALONG, cuffSide, hangingEnd, LEAD_POINTS, leashRope, LINK_POINTS, ringPoint, ROPE_RADIUS } from './rope.ts';

const v3 = (x: number, y: number, z: number): Vec3 => [x, y, z];

/** Wrists 16 cm apart in front of a standing body, the handle 0.9 m ahead at hand height. */
const rope = (handle: Vec3, length = 1.2, linkLength = 0.16) => leashRope({
  ringL: v3(0.06, 1.0, 0.3), dirL: v3(-1, 0, 0), ringR: v3(-0.06, 1.0, 0.3), dirR: v3(1, 0, 0),
  handle, handleDir: v3(0, -1, 0), length, linkLength,
});

describe('leash rope', () => {
  it('keeps the lead and link lengths and sags below the chord', () => {
    const { link, lead } = rope(v3(0, 1.0, 1.0));
    expect(link.taut).toBe(false);
    expect(lead.taut).toBe(false);
    expect(link.points).toHaveLength(LINK_POINTS);
    expect(lead.points).toHaveLength(LEAD_POINTS);
    expect(Math.abs(polylineLength(link.points) - 0.16)).toBeLessThan(0.01);
    expect(Math.abs(polylineLength(lead.points) - 1.2)).toBeLessThan(0.02);
    // The lead hangs below both of its ends.
    expect(Math.min(...lead.points.map((p) => p[1]))).toBeLessThan(0.9);
    // It starts at the link's middle and ends at the handle's snap.
    expect(lead.points[lead.points.length - 1]).toEqual([0, 1.0, 1.0]);
    expect(Math.abs((lead.points[0] as Vec3)[0])).toBeLessThan(0.01);
  });

  it('is pulled straight past its length (lead and link)', () => {
    const { lead } = rope(v3(0, 1.0, 2.5));
    expect(lead.taut).toBe(true);
    const first = lead.points[0] as Vec3;
    const last = lead.points[lead.points.length - 1] as Vec3;
    for (const p of lead.points) {
      // Every point is on the segment from the link to the handle.
      const u = (p[2] - first[2]) / (last[2] - first[2]);
      expect(p[1]).toBeCloseTo(first[1] + (last[1] - first[1]) * u, 6);
    }
    const wide = leashRope({
      ringL: v3(0.3, 1, 0), dirL: v3(-1, 0, 0), ringR: v3(-0.3, 1, 0), dirR: v3(1, 0, 0), handle: v3(0, 1, 1), handleDir: v3(0, -1, 0),
      length: 1.5, linkLength: 0.16,
    });
    expect(wide.link.taut).toBe(true);
  });

  it('is deterministic', () => {
    expect(rope(v3(0.4, 0.8, 0.9), 2)).toEqual(rope(v3(0.4, 0.8, 0.9), 2));
  });

  it('stays above the floor when the lead is long', () => {
    const { lead } = rope(v3(0.2, 0.5, 0.6), 3);
    for (const p of lead.points) expect(p[1]).toBeGreaterThanOrEqual(ROPE_RADIUS - 1e-9);
  });

  it('puts the cuffs up the forearm and the D-rings toward the other wrist', () => {
    const center = v3(0, 0, 0);
    const axis = v3(0, 0, 0);
    cuffCenter(v3(0.1, 1, 0.3), v3(0.1, 1, 0.04), center, axis);
    expect(center[2]).toBeCloseTo(0.3 - 0.26 * CUFF_ALONG, 6);
    expect(axis).toEqual([0, 0, 1]);
    const side = v3(0, 0, 0);
    cuffSide(center, axis, v3(-0.1, 1, 0.25), side);
    expect(side[0]).toBeCloseTo(-1, 6);
    expect(side[2]).toBeCloseTo(0, 6);
    // Degenerate: the other cuff on the axis still gives a unit side across it.
    cuffSide(center, axis, v3(0.1, 1, 0.5), side);
    expect(Math.hypot(...side)).toBeCloseTo(1, 6);
    expect(side[0] * axis[0] + side[1] * axis[1] + side[2] * axis[2]).toBeCloseTo(0, 6);
    const ring = v3(0, 0, 0);
    ringPoint(center, v3(-1, 0, 0), 0.03, ring);
    expect(ring[0]).toBeLessThan(0.1 - 0.03);
  });

  it('hangs onto the floor when nobody wears it', () => {
    expect(hangingEnd(v3(0, 1.4, 0), 1.2)[1]).toBeCloseTo(1.4 - 0.96, 6);
    expect(hangingEnd(v3(0, 0.5, 0), 3)[1]).toBe(ROPE_RADIUS);
  });
});

describe('leash handle keys', () => {
  const keys: HoseEndKey[] = [
    { t: 0, target: handTarget('ann') },
    { t: 4, target: { type: 'object', id: 'bed', offset: [0, 0.95, -1.03] } },
    { t: 9, target: handTarget('bea', 'hand_l') },
  ];

  it('steps between targets with a smooth move after each key', () => {
    expect(sampleHandle(keys, 2).target).toEqual(handTarget('ann'));
    const moving = sampleHandle(keys, 4 + LEASH_MOVE / 2);
    expect(moving.target.type).toBe('object');
    expect(moving.from).toEqual(handTarget('ann'));
    expect(moving.blend).toBeGreaterThan(0.3);
    expect(moving.blend).toBeLessThan(0.7);
    const settled = sampleHandle(keys, 5);
    expect(settled.from).toBeNull();
    expect(settled.blend).toBe(1);
    expect(sampleHandle([], 3).target.type).toBe('free');
  });

  it('lists the holding hands (both while it passes from one hand to another)', () => {
    expect(holdingHands(sampleHandle(keys, 2))).toEqual(['ann:hand_r']);
    expect(holdingHands(sampleHandle(keys, 6))).toEqual([]);
    expect(holdingHands(sampleHandle([{ t: 0, target: handTarget('ann') }, { t: 1, target: handTarget('bea') }], 1.2))).toEqual(['bea:hand_r', 'ann:hand_r']);
    expect(leashGripHands(keys).get('bea')?.has('l')).toBe(true);
    expect(leashGripHands(keys).has('bed')).toBe(false);
  });

  it('replaces the first key at the start and inserts later keys in order', () => {
    const one = [{ t: 0, target: handTarget('ann') }];
    expect(withHandleKey(one, 0.001, { type: 'free' })).toEqual([{ t: 0, target: { type: 'free' } }]);
    const two = withHandleKey(one, 3, handTarget('bea'));
    expect(two.map((k) => k.t)).toEqual([0, 3]);
    expect(withHandleKey(two, 1.5, { type: 'free' }).map((k) => k.t)).toEqual([0, 1.5, 3]);
  });

  it('drops keys on missing items and on the leash itself', () => {
    const cleaned = cleanLeashKeys([...keys, { t: 12, target: { type: 'object', id: 'self', offset: [0, 0, 0] } }], (id) => id !== 'bed', 'self');
    expect(cleaned.map((k) => k.t)).toEqual([0, 9]);
  });
});

/** Ann wears the leash, Bea holds the handle; a bed to tie it to. */
function scene(): SceneDoc {
  const doc = createEmptyDocument('t', '2026-11-02T00:00:00.000Z');
  const ann = createCharacter('ann', 'male', 'Ann');
  const bea = createCharacter('bea', 'female', 'Bea');
  const bed = createProp('bed', 'furniture.bed_double', 'Bed');
  const leash = createProp('leash', 'prop.leash_handle', 'Leash');
  leash.prank = {
    ...defaultPrank('leash', 3), holder: { characterId: 'ann', socket: 'wrists' },
    leash: defaultLeash([{ t: 0, target: handTarget('bea') }, { t: 5, target: { type: 'object', id: 'bed', offset: [0, 0.95, -1.03] } }]),
  };
  leash.parentId = 'ann';
  for (const e of [ann, bea, bed, leash]) {
    doc.entities[e.id] = e;
    doc.order.push(e.id);
  }
  return doc;
}

const leashOf = (doc: SceneDoc): PropEntity => doc.entities.leash as PropEntity;

describe('leash document', () => {
  it('is a worn prank kind that never fires', () => {
    expect(prankDef('leash').assetId).toBe('prop.leash_handle');
    expect(prankDef('leash').holdSocket).toBe('wrists');
    expect(prankKindOfAsset('prop.leash_handle')).toBe('leash');
    expect(isHeldKind('leash')).toBe(true);
    expect(isTriggerKind('leash')).toBe(false);
    expect(defaultLeash()).toEqual({ length: DEFAULT_LEASH_LENGTH, linkLength: DEFAULT_LEASH_LINK, keys: [] });
  });

  it('round-trips through save and load; a file without a leash loads unchanged', () => {
    const doc = scene();
    const loaded = parseProject(serializeProject(doc));
    expect(leashOf(loaded).prank?.leash).toEqual(leashOf(doc).prank?.leash);
    expect(leashOf(loaded).prank?.holder).toEqual({ characterId: 'ann', socket: 'wrists' });
    const plain = createEmptyDocument('p', '2026-11-02T00:00:00.000Z');
    const pin = createProp('pin', 'prop.clothespin', 'Clothespin');
    pin.prank = defaultPrank('clothespin', 1);
    plain.entities.pin = pin;
    plain.order.push('pin');
    const back = parseProject(serializeProject(plain)).entities.pin as PropEntity;
    expect(back.prank && 'leash' in back.prank).toBe(false);
  });

  it('rejects lengths out of range', () => {
    const doc = scene();
    const prank = leashOf(doc).prank;
    if (!prank?.leash) throw new Error('no leash');
    prank.leash.length = LEASH_LENGTH_RANGE[1] + 1;
    expect(() => parseProject(serializeProject(doc))).toThrow();
    prank.leash.length = 1;
    prank.leash.linkLength = LEASH_LINK_RANGE[0] / 2;
    expect(() => parseProject(serializeProject(doc))).toThrow();
  });

  it('turns keys on a deleted item into free keys (load and delete)', () => {
    const doc = scene();
    delete doc.entities.bed;
    doc.order = doc.order.filter((id) => id !== 'bed');
    const loaded = parseProject(serializeProject(doc));
    expect(leashOf(loaded).prank?.leash?.keys.map((k) => k.target.type)).toEqual(['bone', 'free']);
    const docs = createDocStore(scene());
    docs.dispatch(removeEntities, { ids: ['bea'] });
    expect(leashOf(docs.store.getState().doc).prank?.leash?.keys.map((k) => k.target.type)).toEqual(['free', 'object']);
  });

  it('setLeash and setLeashKeys are one undo step each', () => {
    const docs = createDocStore(createEmptyDocument('t', '2026-11-02T00:00:00.000Z'));
    const start = scene();
    for (const id of start.order) docs.dispatch(addEntity, { entity: start.entities[id] as SceneDoc['entities'][string] });
    const doc = (): SceneDoc => docs.store.getState().doc;
    docs.dispatch(setLeash, { id: 'leash', patch: { length: 9, linkLength: 0.3 }, label: 'Leash length' });
    expect(leashOf(doc()).prank?.leash?.length).toBe(LEASH_LENGTH_RANGE[1]);
    expect(leashOf(doc()).prank?.leash?.linkLength).toBe(0.3);
    docs.undo();
    expect(leashOf(doc()).prank?.leash?.length).toBe(DEFAULT_LEASH_LENGTH);
    expect(leashOf(doc()).prank?.leash?.linkLength).toBe(DEFAULT_LEASH_LINK);
    docs.redo();
    expect(leashOf(doc()).prank?.leash?.length).toBe(LEASH_LENGTH_RANGE[1]);

    const keys = withHandleKey(leashOf(doc()).prank?.leash?.keys ?? [], 8, handTarget('bea', 'hand_l'));
    docs.dispatch(setLeashKeys, { id: 'leash', keys: [...keys, { t: 10, target: { type: 'object', id: 'gone', offset: [0, 0, 0] } }], label: 'Hold leash', transform: { position: [1, 2, 3] } });
    expect(leashOf(doc()).prank?.leash?.keys.map((k) => k.t)).toEqual([0, 5, 8]);
    expect(leashOf(doc()).transform.position).toEqual([1, 2, 3]);
    docs.undo();
    expect(leashOf(doc()).prank?.leash?.keys.map((k) => k.t)).toEqual([0, 5]);
    expect(leashOf(doc()).transform.position).toEqual([0, 0, 0]);
    // The length change is still there: each command was its own step.
    expect(leashOf(doc()).prank?.leash?.length).toBe(LEASH_LENGTH_RANGE[1]);
  });
});

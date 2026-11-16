// Follow-up #45 (SPEC §49.3): the gas mask put on at a time and carried before it: the worn rule, no capture before
// the put-on time, save and load, missing carry targets and the commands (one undo step each).
import { describe, expect, it } from 'vitest';
import { setGasMask, setHoseKeys, setMaskCarry } from '../../../document/commands/gasMask.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../../document/factory.ts';
import { dropMissingPrankLinks } from '../../../document/prankSchema.ts';
import { parseProject, serializeProject } from '../../../document/serialize.ts';
import { createDocStore } from '../../../document/store.ts';
import type { PropEntity, SceneDoc } from '../../../document/types.ts';
import { createFartEvent } from '../../../particles/events.ts';
import { defaultPrank } from '../model.ts';
import { allCaptures } from './capture.ts';
import { wornAt, wornIn } from './fill.ts';
import { carriedAt, defaultGasMask, hipsTarget, type HoseEndKey, ON_MOVE } from './model.ts';

const hand = (characterId: string, bone = 'hand_r'): HoseEndKey['target'] => ({ type: 'bone', characterId, bone, offset: [0, 0, 0] });

/** Max wears a mask put on at `onAt`, carried from the desk to Ann's right hand at 3 s; its end rides on Ann's hips. */
function scene(onAt: number | null, carry?: HoseEndKey[]): SceneDoc {
  const doc = createEmptyDocument('t', '2026-11-02T00:00:00.000Z');
  doc.timeline.duration = 30;
  const ann = createCharacter('ann', 'female', 'Ann');
  const max = createCharacter('max', 'male', 'Max');
  const desk = createProp('desk', 'prop.game_desk', 'Desk');
  const mask = createProp('mask', 'prop.gas_mask', 'Gas mask');
  mask.prank = {
    ...defaultPrank('gasmask', 1), holder: { characterId: 'max', socket: 'face' },
    mask: { ...defaultGasMask('end'), ...(onAt !== null ? { onAt } : {}), ...(carry ? { carry } : {}) },
  };
  mask.parentId = 'max';
  const end = createProp('end', 'prop.gas_mask_hose_end', 'Hose end');
  end.prank = { ...defaultPrank('hoseend', 2), hose: { maskId: 'mask', keys: [{ t: 0, target: hipsTarget('ann') }] } };
  end.parentId = 'mask';
  for (const e of [ann, max, desk, mask, end]) {
    doc.entities[e.id] = e;
    doc.order.push(e.id);
  }
  doc.timeline.tracks.ann = { events: [createFartEvent('early', 4, { seed: 1 }), createFartEvent('late', 12, { seed: 2 })] };
  return doc;
}

const DESK_TO_HAND: HoseEndKey[] = [
  { t: 0, target: { type: 'object', id: 'desk', offset: [0.1, 0.94, 0.2] } },
  { t: 3, target: hand('ann') },
];

const maskOf = (doc: SceneDoc): PropEntity => doc.entities.mask as PropEntity;

describe('gas mask put on at a time (follow-up #45)', () => {
  it('is worn from onAt until offAt, and like before without onAt', () => {
    for (const t of [0, 5, 9.99, 10, 20]) expect(wornIn({ offAt: 10 }, t)).toBe(wornAt(10, t));
    expect(wornIn({ onAt: null, offAt: null }, 0)).toBe(true);
    expect(wornIn({ onAt: 8, offAt: null }, 7.99)).toBe(false);
    expect(wornIn({ onAt: 8, offAt: null }, 8)).toBe(true);
    expect(wornIn({ onAt: 8, offAt: 15 }, 15)).toBe(false);
    expect(carriedAt({ onAt: 8 }, 8 + ON_MOVE - 0.01)).toBe(true);
    expect(carriedAt({ onAt: 8 }, 8 + ON_MOVE)).toBe(false);
    expect(carriedAt({}, 0)).toBe(false);
  });

  it('captures nothing before onAt', () => {
    expect(allCaptures(scene(null), () => true).byMask.get('mask')?.map((c) => c.eventId)).toEqual(['early', 'late']);
    expect(allCaptures(scene(8, DESK_TO_HAND), () => true).byMask.get('mask')?.map((c) => c.eventId)).toEqual(['late']);
  });

  it('round-trips through save and load, and files without it stay without', () => {
    const loaded = parseProject(serializeProject(scene(8, DESK_TO_HAND)));
    expect(maskOf(loaded).prank?.mask?.onAt).toBe(8);
    expect(maskOf(loaded).prank?.mask?.carry).toEqual(DESK_TO_HAND);
    const plain = parseProject(serializeProject(scene(null))).entities.mask as PropEntity;
    expect(plain.prank?.mask && 'onAt' in plain.prank.mask).toBe(false);
    expect(plain.prank?.mask && 'carry' in plain.prank.mask).toBe(false);
  });

  it('turns carry keys on removed items into free keys', () => {
    const doc = scene(8, DESK_TO_HAND);
    const mask = maskOf(doc);
    const { ann: _ann, ...rest } = doc.entities;
    dropMissingPrankLinks(mask, rest);
    expect(mask.prank?.mask?.carry?.map((k) => k.target.type)).toEqual(['object', 'free']);
    expect(mask.prank?.mask?.carry?.[1]?.t).toBe(3);
  });

  it('sets the put-on time and the carry keys in one undo step each', () => {
    const docs = createDocStore(scene(null));
    docs.dispatch(setGasMask, { id: 'mask', patch: { onAt: 7.5 }, label: 'Put on' });
    expect(maskOf(docs.store.getState().doc).prank?.mask?.onAt).toBe(7.5);
    // Never on itself or its own hose end; a missing character goes.
    const keys: HoseEndKey[] = [...DESK_TO_HAND, { t: 4, target: { type: 'object', id: 'mask', offset: [0, 0, 0] } },
      { t: 5, target: { type: 'object', id: 'end', offset: [0, 0, 0] } }, { t: 6, target: hand('nobody') }];
    docs.dispatch(setMaskCarry, { id: 'mask', keys, label: 'Carry', transform: { position: [1, 2, 3] } });
    const after = maskOf(docs.store.getState().doc);
    expect(after.prank?.mask?.carry).toEqual(DESK_TO_HAND);
    expect(after.transform.position).toEqual([1, 2, 3]);
    docs.undo();
    expect(maskOf(docs.store.getState().doc).prank?.mask?.carry).toBeUndefined();
    expect(maskOf(docs.store.getState().doc).prank?.mask?.onAt).toBe(7.5);
    docs.dispatch(setGasMask, { id: 'mask', patch: { onAt: null }, label: 'From the start' });
    expect('onAt' in (maskOf(docs.store.getState().doc).prank?.mask ?? {})).toBe(false);
    // The hose end may ride on the mask.
    docs.dispatch(setHoseKeys, { id: 'end', keys: [{ t: 0, target: { type: 'object', id: 'mask', offset: [0, -0.2, 0.05] } }], label: 'Ride' });
    expect((docs.store.getState().doc.entities.end as PropEntity).prank?.hose?.keys[0]?.target).toMatchObject({ type: 'object', id: 'mask' });
  });
});

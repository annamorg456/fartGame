import { describe, expect, it } from 'vitest';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import type { SceneDoc } from '../../document/types.ts';
import { defaultLeash, handTarget } from '../../interaction/pranks/leash/model.ts';
import { defaultPrank } from '../../interaction/pranks/model.ts';
import { heldGrips } from '../hands/handFrame.ts';
import { installLeashGrips, leashHandKeys } from './leashGrips.ts';

/** Bea holds the handle from 0 s, it is tied to the bed at 5 s and in Cleo's left hand from 9 s; Ann wears it. */
function scene(): SceneDoc {
  const doc = createEmptyDocument('t', '2026-11-02T00:00:00.000Z');
  const ann = createCharacter('ann', 'male', 'Ann');
  const bea = createCharacter('bea', 'female', 'Bea');
  const cleo = createCharacter('cleo', 'female', 'Cleo');
  const bed = createProp('bed', 'furniture.bed_double', 'Bed');
  const leash = createProp('leash', 'prop.leash_handle', 'Leash');
  leash.prank = {
    ...defaultPrank('leash', 1), holder: { characterId: 'ann', socket: 'wrists' },
    leash: defaultLeash([
      { t: 0, target: handTarget('bea') }, { t: 5, target: { type: 'object', id: 'bed', offset: [0, 0.95, -1.03] } },
      { t: 9, target: handTarget('cleo', 'hand_l') },
    ]),
  };
  for (const e of [ann, bea, cleo, bed, leash]) {
    doc.entities[e.id] = e;
    doc.order.push(e.id);
  }
  return doc;
}

describe('leash grips', () => {
  it('lists every leash with keys as a timed hand source', () => {
    expect([...leashHandKeys(scene())].map((s) => s.keys.length)).toEqual([3]);
    expect([...leashHandKeys(createEmptyDocument('e', '2026-11-02T00:00:00.000Z'))]).toEqual([]);
  });

  it('closes a hand only while the handle is in it; the wearer\'s wrists never grip', () => {
    installLeashGrips();
    const doc = scene();
    expect(heldGrips(doc, 'bea', 2).r).toBe('hose');
    expect(heldGrips(doc, 'bea', 7).r).toBeNull();
    expect(heldGrips(doc, 'cleo', 7).l).toBeNull();
    expect(heldGrips(doc, 'cleo', 10).l).toBe('hose');
    expect(heldGrips(doc, 'ann', 2)).toEqual({ l: null, r: null });
  });
});

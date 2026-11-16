// Follow-up #45 (SPEC §49.3): time-aware grips: a hand grips only while the key sampled at t puts the item in it (a
// hose end, a carried gas mask until it is on, kinds other modules register).
import { describe, expect, it } from 'vitest';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import type { SceneDoc } from '../../document/types.ts';
import { defaultGasMask, hipsTarget, type HoseEndKey, ON_MOVE } from '../../interaction/pranks/gasMask/model.ts';
import { defaultPrank } from '../../interaction/pranks/model.ts';
import { handFrameOf, heldGrips, registerHandKeys } from './handFrame.ts';

const hand = (characterId: string, bone: string): HoseEndKey['target'] => ({ type: 'bone', characterId, bone, offset: [0, 0, 0] });

/** Ann carries Max's mask in her right hand from 3 s until it goes on at 8 s; the hose end is in her left hand 1–2 s. */
function scene(): SceneDoc {
  const doc = createEmptyDocument('t', '2026-11-02T00:00:00.000Z');
  const ann = createCharacter('ann', 'female', 'Ann');
  const max = createCharacter('max', 'male', 'Max');
  const mask = createProp('mask', 'prop.gas_mask', 'Gas mask');
  mask.prank = {
    ...defaultPrank('gasmask', 1), holder: { characterId: 'max', socket: 'face' },
    mask: { ...defaultGasMask('end'), onAt: 8, carry: [{ t: 0, target: { type: 'free' } }, { t: 3, target: hand('ann', 'hand_r') }] },
  };
  const end = createProp('end', 'prop.gas_mask_hose_end', 'Hose end');
  end.prank = {
    ...defaultPrank('hoseend', 2),
    hose: { maskId: 'mask', keys: [{ t: 0, target: { type: 'free' } }, { t: 1, target: hand('ann', 'hand_l') }, { t: 2, target: hipsTarget('ann') }] },
  };
  for (const e of [ann, max, mask, end]) {
    doc.entities[e.id] = e;
    doc.order.push(e.id);
  }
  return doc;
}

describe('time-aware grips (follow-up #45)', () => {
  it('grips a hand only while a sampled key puts the item in it', () => {
    const doc = scene();
    expect(heldGrips(doc, 'ann', 0.5)).toEqual({ l: null, r: null });
    expect(heldGrips(doc, 'ann', 1.5)).toEqual({ l: 'hose', r: null });
    expect(heldGrips(doc, 'ann', 2.5)).toEqual({ l: null, r: null });
    expect(heldGrips(doc, 'ann', 5).r).toBe('pillow');
    expect(heldGrips(doc, 'ann', 8 + ON_MOVE)).toEqual({ l: null, r: null });
    // Without a time (the old rule): any key on a hand holds.
    expect(heldGrips(doc, 'ann')).toEqual({ l: 'hose', r: 'pillow' });
    expect(heldGrips(doc, 'max', 5)).toEqual({ l: null, r: null });
  });

  it('hands out the same frame while the grips stay the same', () => {
    const doc = scene();
    expect(handFrameOf(doc, 'ann', 5)).toBe(handFrameOf(doc, 'ann', 6));
    expect(handFrameOf(doc, 'ann', 5)?.grip).toEqual({ l: null, r: 'pillow' });
    expect(handFrameOf(doc, 'ann', 0.5)?.grip).toEqual({ l: null, r: null });
    expect(handFrameOf(doc, 'mask', 1)).toBeNull();
  });

  it('lets go of a held spray can while it is keyed hidden', () => {
    const doc = scene();
    const can = createProp('can', 'prop.fart_spray', 'Spray');
    can.prank = { ...defaultPrank('spraycan', 3), holder: { characterId: 'max', socket: 'hand_r' } };
    doc.entities.can = can;
    doc.order.push('can');
    expect(heldGrips(doc, 'max', 9).r).toBe('spraycan');
    doc.timeline.tracks.can = { params: { 'prop.visible': [{ t: 0, value: 1, easing: 'linear' }, { t: 5, value: 0, easing: 'linear' }] } };
    const keyed = { ...doc };
    expect(heldGrips(keyed, 'max', 2).r).toBe('spraycan');
    expect(heldGrips(keyed, 'max', 6).r).toBeNull();
    expect(heldGrips(keyed, 'max').r).toBe('spraycan');
  });

  it('takes timed hand items registered by other modules', () => {
    const doc = scene();
    const keys: HoseEndKey[] = [{ t: 0, target: { type: 'free' } }, { t: 2, target: hand('max', 'hand_l') }];
    registerHandKeys((d) => (d === doc ? [{ grip: 'hose', keys }] : []));
    expect(heldGrips(doc, 'max', 1).l).toBeNull();
    expect(heldGrips(doc, 'max', 2.5).l).toBe('hose');
  });
});

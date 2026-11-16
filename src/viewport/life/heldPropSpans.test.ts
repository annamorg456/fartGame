// §49.3 (follow-up #45): fidgets keep away from the spans where a keyed hand prop (lipstick, brush, phone, book) is in
// the hand; Auto and None leave the hand free.
import { describe, expect, it } from 'vitest';
import { HAND_PROP_PARAM, handPropIndex } from '../../animation/timeline/rows/propRows.ts';
import { createCharacter, createEmptyDocument } from '../../document/factory.ts';
import { heldPropSpans } from './lifePlan.ts';

const docWith = (keys: Array<[number, string]>) => {
  const doc = createEmptyDocument('t', '2026-11-02T00:00:00.000Z');
  const c = createCharacter('w1', 'female', 'Ava');
  doc.entities[c.id] = c;
  doc.order.push(c.id);
  if (keys.length) {
    doc.timeline.tracks[c.id] = {
      params: { [HAND_PROP_PARAM]: keys.map(([t, choice]) => ({ t, value: handPropIndex(choice), easing: 'linear' as const })) },
    };
  }
  return doc;
};

describe('heldPropSpans', () => {
  it('is empty without hand prop keys', () => {
    expect(heldPropSpans(docWith([]), 'w1', 100)).toEqual([]);
  });

  it('spans each held step up to the next key, the last one to the horizon', () => {
    const doc = docWith([[0, 'none'], [61.5, 'lipstick'], [66, 'brush'], [70, 'none'], [90, 'phone']]);
    expect(heldPropSpans(doc, 'w1', 100)).toEqual([
      { start: 61.5, end: 66 }, { start: 66, end: 70 }, { start: 90, end: 100 },
    ]);
  });

  it('holds the first key from 0 (step keys)', () => {
    const doc = docWith([[5, 'book'], [8, 'auto']]);
    expect(heldPropSpans(doc, 'w1', 20)).toEqual([{ start: 0, end: 8 }]);
  });
});

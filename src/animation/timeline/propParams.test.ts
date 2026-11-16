// Follow-up #45 (SPEC §49.3): props shown or hidden over time and the hand prop over time (step params).
import { describe, expect, it } from 'vitest';
import { HAND_PROP_CHOICES } from '../attach/HandPropSlot.ts';
import { patchPose } from '../../document/commands/pose.ts';
import { createCharacter, createEmptyDocument, createProp } from '../../document/factory.ts';
import { parseProject, serializeProject } from '../../document/serialize.ts';
import { evaluateEntity } from './evaluate.ts';
import type { EntityTracks } from './model.ts';
import { paramsOf, timelineParam } from './params.ts';
import { entityRows, paramRow } from './rows.ts';
import { HAND_PROP_PARAM, handPropIndex, PROP_VISIBLE_PARAM } from './rows/propRows.ts';

const step = (keys: Array<[number, number]>): EntityTracks['params'] => ({ [PROP_VISIBLE_PARAM]: keys.map(([t, value]) => ({ t, value, easing: 'linear' as const })) });

describe('prop.visible (follow-up #45)', () => {
  it('hides and shows a prop by step keys', () => {
    const prop = createProp('p', 'prop.gas_mask', 'Mask');
    const tracks: EntityTracks = { params: step([[0, 0], [5, 1], [9, 0]]) };
    const at = (t: number): boolean => {
      const e = evaluateEntity(prop, tracks, t);
      return e.kind === 'prop' && e.visible;
    };
    expect([at(0), at(4.99), at(5), at(8.5), at(9), at(20)]).toEqual([false, false, true, true, false, false]);
    expect(prop.visible).toBe(true);
    expect(timelineParam(PROP_VISIBLE_PARAM)?.interp).toBe('step');
    expect(paramsOf(prop).map((p) => p.id)).toContain(PROP_VISIBLE_PARAM);
  });

  it('shows its row only once keyed', () => {
    const prop = createProp('p', 'prop.chair', 'Chair');
    const rows = (tracks?: EntityTracks): string[] => entityRows(prop, tracks, (id) => id).map((r) => r.id);
    expect(rows()).not.toContain(paramRow(PROP_VISIBLE_PARAM));
    expect(rows({ params: step([[0, 1], [2, 0]]) })).toContain(paramRow(PROP_VISIBLE_PARAM));
  });
});

describe('character.handProp (follow-up #45)', () => {
  it('keeps today\'s order and appends the new kinds', () => {
    expect(HAND_PROP_CHOICES).toEqual(['auto', 'none', 'phone', 'book', 'lipstick', 'brush', 'pendulum', 'sock', 'tshirt', 'boxers']); // #61: + the hanging props
    expect(handPropIndex('lipstick')).toBe(4);
    expect(handPropIndex('nope')).toBe(0);
  });

  it('changes the hand prop over time', () => {
    const c = createCharacter('c', 'female', 'Ann');
    const keys = [[0, 'none'], [3, 'lipstick'], [6, 'brush'], [9, 'auto']] as const;
    const tracks: EntityTracks = { params: { [HAND_PROP_PARAM]: keys.map(([t, v]) => ({ t, value: handPropIndex(v), easing: 'linear' as const })) } };
    const at = (t: number): string => {
      const e = evaluateEntity(c, tracks, t);
      return e.kind === 'character' ? e.pose.handProp : '';
    };
    expect([at(1), at(4.5), at(7), at(10)]).toEqual(['none', 'lipstick', 'brush', 'auto']);
    expect(entityRows(c, tracks, (id) => id).map((r) => r.id)).toContain(paramRow(HAND_PROP_PARAM));
  });

  it('accepts the lipstick and the brush in commands and files (and hand rests on a body part)', () => {
    const doc = createEmptyDocument('t', '2026-11-02T00:00:00.000Z');
    const c = createCharacter('c', 'female', 'Ann');
    const m = createCharacter('m', 'male', 'Max');
    patchPose(c.pose, { handProp: 'brush' });
    expect(c.pose.handProp).toBe('brush');
    c.limbs = {
      feet: true, speedMatch: true, hands: true, fingers: true, handPose: { l: 'auto', r: 'auto' },
      rests: [{ t: 1, hand: 'r', target: { id: 'm', side: 'l', part: 'cheek_l' } }, { t: 2, hand: 'l', target: { id: 'm', side: 'r' } }],
    };
    for (const e of [c, m]) {
      doc.entities[e.id] = e;
      doc.order.push(e.id);
    }
    const loaded = parseProject(serializeProject(doc)).entities.c;
    expect(loaded?.kind === 'character' ? loaded.pose.handProp : null).toBe('brush');
    expect(loaded?.kind === 'character' ? loaded.limbs?.rests : null).toEqual(c.limbs.rests);
  });
});

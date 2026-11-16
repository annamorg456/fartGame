import { describe, expect, it } from 'vitest';
import { createCharacter, createEmptyDocument, createLight, createProp } from '../../document/factory.ts';
import type { Entity, SceneDoc } from '../../document/types.ts';
import { heavyChange } from './heavyChange.ts';

const base = (): SceneDoc => createEmptyDocument('Test', '2026-10-24T00:00:00.000Z');
const withEntities = (doc: SceneDoc, ...entities: Entity[]): SceneDoc => ({
  ...doc,
  entities: { ...doc.entities, ...Object.fromEntries(entities.map((e) => [e.id, e])) },
  order: [...doc.order, ...entities.map((e) => e.id)],
});

describe('heavyChange', () => {
  it('ignores identical documents and light edits', () => {
    const doc = withEntities(base(), createLight('l1', 'point', 'Lamp'));
    expect(heavyChange(doc, doc)).toBeNull();
    const brighter = { ...doc, entities: { ...doc.entities, l1: { ...createLight('l1', 'point', 'Lamp'), intensity: 99 } } };
    expect(heavyChange(doc, brighter)).toBeNull();
  });

  it('flags a new room and a new lighting preset', () => {
    const doc = base();
    const room = { ...doc, room: { assetId: 'room.living' } as SceneDoc['room'] };
    expect(heavyChange(doc, room)).toBe('Loading room');
    expect(heavyChange(doc, { ...doc, lighting: { ...doc.lighting, presetId: 'night' } })).toBe('Changing lighting');
  });

  it('flags added characters and many new entities, not a single prop', () => {
    const doc = base();
    expect(heavyChange(doc, withEntities(doc, createProp('p1', 'prop.plant', 'Plant')))).toBeNull();
    expect(heavyChange(doc, withEntities(doc, createCharacter('c1', 'female', 'Rosa')))).toBe('Loading characters');
    const many = withEntities(doc, ...['a', 'b', 'c', 'd', 'e'].map((id) => createProp(id, 'prop.plant', id)));
    expect(heavyChange(doc, many)).toBe('Loading scene');
  });

  it('flags a change of the light setup (count, type, shadows, visibility)', () => {
    const doc = withEntities(base(), createLight('l1', 'point', 'Lamp'));
    expect(heavyChange(doc, withEntities(doc, createLight('l2', 'spot', 'Spot')))).toBe('Updating lights');
    const shadowless = { ...doc, entities: { ...doc.entities, l1: { ...createLight('l1', 'point', 'Lamp'), castShadow: !createLight('l1', 'point', 'Lamp').castShadow } } };
    expect(heavyChange(doc, shadowless)).toBe('Updating lights');
  });
});

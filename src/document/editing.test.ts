import { describe, expect, it } from 'vitest';
import { addEntity, moveInOrder, reorderEntities, setTransforms } from './commands/entities.ts';
import { createCharacter, createEmptyDocument, createProp } from './factory.ts';
import { createDocStore } from './store.ts';

describe('moveInOrder (B12 Outliner reorder)', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('moves one item before or after a target', () => {
    expect(moveInOrder(order, ['e'], 'b', 'before')).toEqual(['a', 'e', 'b', 'c', 'd']);
    expect(moveInOrder(order, ['a'], 'c', 'after')).toEqual(['b', 'c', 'a', 'd', 'e']);
    expect(moveInOrder(order, ['a'], 'e', 'after')).toEqual(['b', 'c', 'd', 'e', 'a']);
  });

  it('moves several items together, keeping their relative order', () => {
    expect(moveInOrder(order, ['d', 'a'], 'c', 'after')).toEqual(['b', 'c', 'a', 'd', 'e']);
  });

  it('ignores unknown ids and drops onto a moved item', () => {
    expect(moveInOrder(order, ['x'], 'c', 'after')).toEqual(order);
    expect(moveInOrder(order, ['b', 'c'], 'c', 'after')).toEqual(order);
    expect(moveInOrder(order, ['b'], 'missing', 'before')).toEqual(order);
  });
});

function setup() {
  const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createProp('vase', 'furniture.ceramic_vase_01', 'Vase', [0, 0.45, 0]) });
  docs.dispatch(addEntity, { entity: createProp('table', 'furniture.modern_coffee_table_01', 'Table', [1, 0, 0]) });
  docs.dispatch(addEntity, { entity: createCharacter('c1', 'female', 'Woman', [2, 0, 0]) });
  return { docs, doc: () => docs.store.getState().doc };
}

describe('reorder and group transform commands (B12)', () => {
  it('reorders in one undo step', () => {
    const { docs, doc } = setup();
    docs.dispatch(reorderEntities, { ids: ['c1'], targetId: 'vase', position: 'before' });
    expect(doc().order).toEqual(['c1', 'vase', 'table']);
    docs.undo();
    expect(doc().order).toEqual(['vase', 'table', 'c1']);
  });

  it('a no-op reorder adds no history entry', () => {
    const { docs } = setup();
    const label = docs.store.getState().undoLabel;
    docs.dispatch(reorderEntities, { ids: ['vase'], targetId: 'table', position: 'before' });
    expect(docs.store.getState().undoLabel).toBe(label);
  });

  it('transforms several items in one step and keeps characters on the floor', () => {
    const { docs, doc } = setup();
    docs.dispatch(setTransforms, {
      items: [
        { id: 'vase', transform: { position: [1, 0.5, 1] } },
        { id: 'c1', transform: { position: [3, 0.5, 1], scale: [2, 2, 2] } },
      ],
    });
    expect(doc().entities.vase?.transform.position).toEqual([1, 0.5, 1]);
    expect(doc().entities.c1?.transform.position).toEqual([3, 0, 1]);
    expect(doc().entities.c1?.transform.scale).toEqual([1, 1, 1]);
    docs.undo();
    expect(doc().entities.vase?.transform.position).toEqual([0, 0.45, 0]);
    expect(doc().entities.c1?.transform.position).toEqual([2, 0, 0]);
  });
});

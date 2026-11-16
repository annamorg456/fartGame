import { describe, expect, it } from 'vitest';
import {
  addEntity, duplicateEntities, removeEntities, renameEntity, setLocked, setProjectName, setTransform, setVisibility,
} from './commands/entities.ts';
import { createEmptyDocument, createProp } from './factory.ts';
import { HISTORY_LIMIT } from './history.ts';
import { createDocStore } from './store.ts';

function setup() {
  let clock = 0;
  const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'), () => clock);
  const tick = (ms: number) => (clock += ms);
  const doc = () => docs.store.getState().doc;
  docs.dispatch(addEntity, { entity: createProp('plant', 'prop.potted_plant_01', 'Plant') });
  docs.dispatch(addEntity, { entity: createProp('table', 'prop.side_table_01', 'Table', [1, 0, 0]) });
  return { docs, doc, tick };
}

describe('document store', () => {
  it('adds entities in outliner order and marks the document dirty', () => {
    const { docs, doc } = setup();
    expect(doc().order).toEqual(['plant', 'table']);
    expect(docs.store.getState().dirty).toBe(true);
    expect(docs.store.getState().undoLabel).toBe('Add Table');
  });

  it('undoes and redoes every command back to identical documents', () => {
    const { docs, doc } = setup();
    const steps: Array<() => void> = [
      () => docs.dispatch(renameEntity, { id: 'plant', name: 'Fern' }),
      () => docs.dispatch(setVisibility, { ids: ['plant'], visible: false }),
      () => docs.dispatch(setLocked, { ids: ['table'], locked: true }),
      () => docs.dispatch(setTransform, { id: 'table', transform: { position: [2, 0, 1], rotationDeg: [0, 45, 0] } }),
      () => docs.dispatch(duplicateEntities, { pairs: [{ from: 'table', to: 'table2' }], offset: [0.5, 0, 0.5] }),
      () => docs.dispatch(removeEntities, { ids: ['plant'] }),
      () => docs.dispatch(setProjectName, { name: 'Living room' }),
    ];
    const snapshots = [doc()];
    for (const step of steps) {
      step();
      snapshots.push(doc());
    }
    for (let i = steps.length; i > 0; i--) {
      docs.undo();
      expect(doc()).toEqual(snapshots[i - 1]);
    }
    for (let i = 1; i <= steps.length; i++) {
      docs.redo();
      expect(doc()).toEqual(snapshots[i]);
    }
  });

  it('keeps unchanged entities referentially equal (structural sharing)', () => {
    const { docs, doc } = setup();
    const table = doc().entities.table;
    docs.dispatch(renameEntity, { id: 'plant', name: 'Fern' });
    expect(doc().entities.table).toBe(table);
  });

  it('ignores commands that change nothing', () => {
    const { docs } = setup();
    const before = docs.store.getState().revision;
    docs.dispatch(renameEntity, { id: 'plant', name: '   ' });
    docs.dispatch(renameEntity, { id: 'missing', name: 'x' });
    expect(docs.store.getState().revision).toBe(before);
    expect(docs.store.getState().undoLabel).toBe('Add Table');
  });

  it('duplicates with a new id, an offset and an unlocked copy right after the source', () => {
    const { docs, doc } = setup();
    docs.dispatch(setLocked, { ids: ['table'], locked: true });
    docs.dispatch(duplicateEntities, { pairs: [{ from: 'plant', to: 'plant2' }], offset: [0.5, 0, 0.5] });
    const copy = doc().entities.plant2;
    expect(copy?.name).toBe('Plant copy');
    expect(copy?.transform.position).toEqual([0.5, 0, 0.5]);
    expect(doc().order).toEqual(['plant', 'plant2', 'table']);
    docs.dispatch(duplicateEntities, { pairs: [{ from: 'table', to: 'table2' }], offset: [0, 0, 0] });
    expect(doc().entities.table2?.locked).toBe(false);
    expect(doc().entities.plant?.transform.position).toEqual([0, 0, 0]);
  });

  it('removes children of removed entities, and undo restores them all', () => {
    const { docs, doc } = setup();
    const child = { ...createProp('vase', 'prop.potted_plant_01', 'Vase'), parentId: 'table' };
    docs.dispatch(addEntity, { entity: child });
    const before = doc();
    docs.dispatch(removeEntities, { ids: ['table'] });
    expect(Object.keys(doc().entities)).toEqual(['plant']);
    expect(doc().order).toEqual(['plant']);
    docs.undo();
    expect(doc()).toEqual(before);
  });

  it('coalesces repeated typing in one field into one undo step', () => {
    const { docs, doc, tick } = setup();
    for (const x of [0.1, 0.2, 0.3]) {
      tick(200);
      docs.dispatch(setTransform, { id: 'plant', transform: { position: [x, 0, 0] }, coalesce: 'plant.position.x' });
    }
    expect(doc().entities.plant?.transform.position).toEqual([0.3, 0, 0]);
    docs.undo();
    expect(doc().entities.plant?.transform.position).toEqual([0, 0, 0]);
    expect(docs.store.getState().undoLabel).toBe('Add Table');
  });

  it('turns a transaction (one drag) into one undo step', () => {
    const { docs, doc } = setup();
    docs.transaction.begin('Move');
    for (let i = 1; i <= 20; i++) docs.dispatch(setTransform, { id: 'plant', transform: { position: [i / 10, 0, 0] } });
    expect(docs.store.getState().undoLabel).toBe('Add Table');
    docs.transaction.commit();
    expect(docs.store.getState().undoLabel).toBe('Move');
    expect(doc().entities.plant?.transform.position).toEqual([2, 0, 0]);
    docs.undo();
    expect(doc().entities.plant?.transform.position).toEqual([0, 0, 0]);
    docs.redo();
    expect(doc().entities.plant?.transform.position).toEqual([2, 0, 0]);
  });

  it('cancels a transaction back to the state before it began', () => {
    const { docs, doc } = setup();
    const before = doc();
    docs.transaction.begin('Rotate');
    docs.dispatch(setTransform, { id: 'table', transform: { rotationDeg: [0, 30, 0] } });
    docs.dispatch(setTransform, { id: 'table', transform: { rotationDeg: [0, 60, 0] } });
    docs.transaction.cancel();
    expect(doc()).toEqual(before);
    expect(docs.store.getState().undoLabel).toBe('Add Table');
    expect(docs.transaction.active).toBe(false);
  });

  it('pushes nothing for an empty transaction', () => {
    const { docs } = setup();
    docs.transaction.begin('Move');
    docs.transaction.commit();
    expect(docs.store.getState().undoLabel).toBe('Add Table');
  });

  it('commits an open transaction before undo', () => {
    const { docs, doc } = setup();
    docs.transaction.begin('Move');
    docs.dispatch(setTransform, { id: 'plant', transform: { position: [1, 0, 0] } });
    docs.undo();
    expect(doc().entities.plant?.transform.position).toEqual([0, 0, 0]);
    docs.redo();
    expect(doc().entities.plant?.transform.position).toEqual([1, 0, 0]);
  });

  it('caps the history at the limit', () => {
    const { docs, doc } = setup();
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) docs.dispatch(renameEntity, { id: 'plant', name: `Plant ${i}` });
    let undos = 0;
    while (docs.store.getState().canUndo) {
      docs.undo();
      undos++;
    }
    expect(undos).toBe(HISTORY_LIMIT);
    expect(doc().entities.plant?.name).toBe('Plant 9');
  });

  it('load replaces the document and clears history and the dirty flag', () => {
    const { docs, doc } = setup();
    docs.load(createEmptyDocument('Fresh'));
    expect(doc().meta.name).toBe('Fresh');
    expect(docs.store.getState()).toMatchObject({ canUndo: false, canRedo: false, dirty: false });
    docs.load(createEmptyDocument('Restored'), { dirty: true });
    expect(docs.store.getState().dirty).toBe(true);
  });

  it('rejects adding an entity twice without changing the document', () => {
    const { docs, doc } = setup();
    const before = doc();
    expect(() => docs.dispatch(addEntity, { entity: createProp('plant', 'x', 'Again') })).toThrow();
    expect(doc()).toBe(before);
  });
});

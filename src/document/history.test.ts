import { describe, expect, it } from 'vitest';
import { COALESCE_WINDOW_MS, History, type HistoryEntry } from './history.ts';

const entry = (label: string, at = 0, coalesceKey?: string): HistoryEntry => ({
  label, at, coalesceKey,
  patches: [{ op: 'replace', path: ['meta', 'name'], value: label }],
  inverse: [{ op: 'replace', path: ['meta', 'name'], value: `before ${label}` }],
});

describe('History', () => {
  it('moves entries between the undo and redo stacks', () => {
    const history = new History();
    history.push(entry('a'));
    history.push(entry('b'));
    expect(history.undoLabel).toBe('b');
    expect(history.undo()?.label).toBe('b');
    expect(history.canRedo).toBe(true);
    expect(history.redoLabel).toBe('b');
    expect(history.redo()?.label).toBe('b');
    expect(history.canRedo).toBe(false);
  });

  it('clears the redo stack on a new entry', () => {
    const history = new History();
    history.push(entry('a'));
    history.undo();
    history.push(entry('b'));
    expect(history.canRedo).toBe(false);
    expect(history.size).toBe(1);
  });

  it('coalesces entries with the same key inside the window, in the right patch order', () => {
    const history = new History();
    history.push(entry('a', 0, 'name'));
    history.push(entry('b', COALESCE_WINDOW_MS - 1, 'name'));
    expect(history.size).toBe(1);
    const merged = history.undo();
    expect(merged?.label).toBe('a');
    expect(merged?.patches.map((p) => p.value)).toEqual(['a', 'b']);
    expect(merged?.inverse.map((p) => p.value)).toEqual(['before b', 'before a']);
  });

  it('does not coalesce outside the window or with a different key', () => {
    const history = new History();
    history.push(entry('a', 0, 'name'));
    history.push(entry('b', COALESCE_WINDOW_MS + 1, 'name'));
    history.push(entry('c', COALESCE_WINDOW_MS + 2, 'other'));
    history.push(entry('d', COALESCE_WINDOW_MS + 3));
    expect(history.size).toBe(4);
  });

  it('drops the oldest entries beyond the limit', () => {
    const history = new History(3);
    for (const label of ['a', 'b', 'c', 'd']) history.push(entry(label));
    expect(history.size).toBe(3);
    history.undo();
    history.undo();
    expect(history.undo()?.label).toBe('b');
    expect(history.canUndo).toBe(false);
  });
});

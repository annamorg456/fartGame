import { describe, expect, it } from 'vitest';
import { type ContextMenuContext, type ContextMenuRow, contextMenuRows, groupRows, registerContextMenu, subjectIds } from './registry.ts';

const ctx = (over: Partial<ContextMenuContext> = {}): ContextMenuContext => ({
  targetId: 'c1', targetKind: 'character', point: [0, 1, 0], selection: [], ...over,
});

const ids = (rows: ContextMenuRow[]): string[] => rows.map((r) => ('separator' in r ? '|' : r.id));

describe('viewport context menu registry (B12)', () => {
  it('groups entries by section with separators between sections', () => {
    const rows = groupRows([
      { id: 'a', label: 'A', section: 'one' },
      { id: 'b', label: 'B', section: 'two' },
      { id: 'c', label: 'C', section: 'one' },
    ]);
    expect(ids(rows)).toEqual(['a', 'c', '|', 'b']);
  });

  it('collects providers in order and unregisters them', () => {
    const offB = registerContextMenu('test-b', () => [{ id: 'b', label: 'B', section: 'later' }], 50);
    const offA = registerContextMenu('test-a', (c) => (c.targetKind === 'character' ? [{ id: 'a', label: 'A', section: 'first' }] : []), 10);
    expect(ids(contextMenuRows(ctx()))).toEqual(['a', '|', 'b']);
    expect(ids(contextMenuRows(ctx({ targetKind: 'empty', targetId: null })))).toEqual(['b']);
    offA();
    offB();
    expect(contextMenuRows(ctx())).toEqual([]);
  });

  it('acts on the whole selection only when the right-clicked item is in it', () => {
    expect(subjectIds(ctx({ selection: ['c1', 'p1'] }))).toEqual(['c1', 'p1']);
    expect(subjectIds(ctx({ selection: ['p1'] }))).toEqual(['c1']);
    expect(subjectIds(ctx({ targetId: null }))).toEqual([]);
  });
});

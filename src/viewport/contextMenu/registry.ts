// Viewport right-click menu framework (B12; used by L1/P2/ATT2 quick actions). Later batches register providers;
// each returns the entries for what was right-clicked. No React here: entries are data, the menu component renders
// them. Sections keep related entries together, in the order they first appear, separated by dividers.
import type { Id } from '../../document/types.ts';

export type ContextTargetKind = 'character' | 'prop' | 'camera' | 'light' | 'emitter' | 'blanket' | 'room' | 'empty';

export interface ContextMenuContext {
  /** The entity under the cursor (null: the room shell or empty space). */
  targetId: Id | null;
  targetKind: ContextTargetKind;
  /** World point under the cursor, when something was hit. */
  point: [number, number, number] | null;
  /** The editor selection when the menu opened (a right-click does not change it). */
  selection: readonly Id[];
}

export interface ContextMenuItem {
  id: string;
  label: string;
  /** Entries of a section sit together; sections are separated by a divider. */
  section: string;
  shortcut?: string;
  /** Greyed out (e.g. a placeholder for a later batch); `hint` explains why. */
  disabled?: boolean;
  hint?: string;
  danger?: boolean;
  run?: () => void;
  /** P2: a submenu (e.g. "Add reaction…"); `run` is ignored when present. */
  children?: ContextMenuItem[];
}

export type ContextMenuProvider = (ctx: ContextMenuContext) => ContextMenuItem[];

export type ContextMenuRow = ContextMenuItem | { separator: true; key: string };

const providers = new Map<string, { order: number; provide: ContextMenuProvider }>();

/** Registers (or replaces) a provider. Lower `order` comes first. Returns an unregister function. */
export function registerContextMenu(key: string, provide: ContextMenuProvider, order = 100): () => void {
  providers.set(key, { order, provide });
  return () => {
    if (providers.get(key)?.provide === provide) providers.delete(key);
  };
}

/** Every provider's entries for a right-click, grouped by section, with separators between sections. */
export function contextMenuRows(ctx: ContextMenuContext): ContextMenuRow[] {
  const items = [...providers.values()]
    .sort((a, b) => a.order - b.order)
    .flatMap((p) => p.provide(ctx));
  return groupRows(items);
}

/** Groups entries by section (first appearance order) and puts a separator between sections. */
export function groupRows(items: readonly ContextMenuItem[]): ContextMenuRow[] {
  const sections = new Map<string, ContextMenuItem[]>();
  for (const item of items) {
    const list = sections.get(item.section);
    if (list) list.push(item);
    else sections.set(item.section, [item]);
  }
  const rows: ContextMenuRow[] = [];
  for (const [section, list] of sections) {
    if (rows.length > 0) rows.push({ separator: true, key: `sep-${section}` });
    rows.push(...list);
  }
  return rows;
}

/** Ids an entry acts on: the whole selection when the right-clicked item is part of it, else just that item. */
export function subjectIds(ctx: ContextMenuContext): Id[] {
  if (!ctx.targetId) return [];
  return ctx.selection.includes(ctx.targetId) ? [...ctx.selection] : [ctx.targetId];
}

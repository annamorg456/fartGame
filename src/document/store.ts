// Document store (SPEC §4.4). Every change goes through `dispatch(command, payload)`: Immer produces the next
// document plus patches, and the history keeps them, so every change is undoable with no hand-written undo code.
// Continuous gestures (gizmo drags, slider drags) run inside a transaction and become one history entry.
import { type Draft, applyPatches, enablePatches, type Patch, produce, produceWithPatches } from 'immer';
import { createStore } from 'zustand/vanilla';
import { createEmptyDocument } from './factory.ts';
import { History } from './history.ts';
import { applyInfo, type ApplyInfo } from './touched.ts';
import type { SceneDoc } from './types.ts';

export type { ApplyInfo } from './touched.ts';

enablePatches();

export interface Command<P> {
  type: string;
  label: (payload: P) => string;
  apply: (draft: Draft<SceneDoc>, payload: P) => void;
  /** Same key + within the coalesce window merges into the previous history entry (e.g. typing in a field). */
  coalesceKey?: (payload: P) => string | undefined;
}

export interface DocState {
  doc: SceneDoc;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  /** Changed since the last save/open/new. */
  dirty: boolean;
  /** Increments on every change (cheap change detection for autosave). */
  revision: number;
  /** What made the last change: a command (or a transaction), undo/redo, or a load/amend (CLIP2 live re-fix). */
  origin: 'edit' | 'history' | 'load';
}

/**
 * Runs after a command, on a draft of the command's result; `before` is the document the command started from and
 * `info` says what the command touched (PERF8: the hook reads only those entities).
 */
export type AfterApply = (draft: Draft<SceneDoc>, before: SceneDoc, info: ApplyInfo) => void;

interface Transaction {
  label: string;
  coalesceKey?: string;
  patches: Patch[];
  /** Inverse patches per dispatch, oldest first (PERF8: flattened once at commit or cancel, not per dispatch). */
  inverse: Patch[][];
}

/** The transaction's inverse patches in undo order (newest dispatch first). */
function flatInverse(t: Transaction): Patch[] {
  const out: Patch[] = [];
  for (let i = t.inverse.length - 1; i >= 0; i--) out.push(...t.inverse[i]!);
  return out;
}

export function createDocStore(initial: SceneDoc = createEmptyDocument(), now: () => number = Date.now) {
  const history = new History();
  let transaction: Transaction | null = null;
  let afterApply: AfterApply | null = null;
  let beforeChange: (() => void) | null = null;

  const store = createStore<DocState>()(() => ({ doc: initial, canUndo: false, canRedo: false, dirty: false, revision: 0, origin: 'load' }));

  const commitState = (doc: SceneDoc, dirty = true, origin: DocState['origin'] = 'edit'): void => {
    store.setState((s) => ({
      doc, dirty, revision: s.revision + 1, origin,
      canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel,
    }));
  };

  /** `options.merge`: fold the change into the latest history entry (one undo step with it; CLIP2 live re-fix). */
  function dispatch<P>(command: Command<P>, payload: P, options: { merge?: boolean } = {}): void {
    beforeChange?.();
    const current = store.getState().doc;
    // PERF8: two phases. The command runs first; the hook then runs on its result and learns from the patch paths
    // which entities changed, so a slider tick no longer drafts every entity. One history entry for both.
    const [mid, commandPatches, commandInverse] = produceWithPatches(current, (draft) => {
      command.apply(draft, payload);
    });
    if (commandPatches.length === 0) return;
    let next = mid;
    let patches = commandPatches;
    let inverse = commandInverse;
    const hook = afterApply;
    if (hook) {
      const info = applyInfo(commandPatches, mid);
      const [after, hookPatches, hookInverse] = produceWithPatches(mid, (draft) => {
        hook(draft, current, info);
      });
      if (hookPatches.length > 0) {
        next = after;
        patches = [...commandPatches, ...hookPatches];
        inverse = [...hookInverse, ...commandInverse];
      }
    }
    if (transaction) {
      transaction.patches.push(...patches);
      transaction.inverse.push(inverse);
    } else {
      history.push({ label: command.label(payload), patches, inverse, coalesceKey: command.coalesceKey?.(payload), at: now() }, options.merge);
    }
    commitState(next);
  }

  function begin(label: string, coalesceKey?: string): void {
    beforeChange?.();
    if (transaction) commit();
    transaction = { label, coalesceKey, patches: [], inverse: [] };
  }

  function commit(): void {
    beforeChange?.();
    const t = transaction;
    transaction = null;
    if (!t || t.patches.length === 0) return;
    history.push({ label: t.label, patches: t.patches, inverse: flatInverse(t), coalesceKey: t.coalesceKey, at: now() });
    commitState(store.getState().doc);
  }

  function cancel(): void {
    beforeChange?.();
    const t = transaction;
    transaction = null;
    if (!t || t.inverse.length === 0) return;
    commitState(applyPatches(store.getState().doc, flatInverse(t)), true, 'history');
  }

  function undo(): void {
    beforeChange?.();
    if (transaction) commit();
    const entry = history.undo();
    if (entry) commitState(applyPatches(store.getState().doc, entry.inverse), true, 'history');
  }

  function redo(): void {
    beforeChange?.();
    if (transaction) commit();
    const entry = history.redo();
    if (entry) commitState(applyPatches(store.getState().doc, entry.patches), true, 'history');
  }

  /** Replaces the document (open/new/restore): clears history and the dirty flag unless told otherwise. */
  function load(doc: SceneDoc, options: { dirty?: boolean } = {}): void {
    beforeChange?.();
    transaction = null;
    history.clear();
    commitState(doc, options.dirty ?? false, 'load');
  }

  /**
   * LGT1: a load-time upgrade (preset lights of older files) applied without a history entry and without changing the
   * dirty flag, while nothing has been edited yet. After an edit it is an ordinary, undoable dispatch.
   */
  function amend<P>(command: Command<P>, payload: P): void {
    if (transaction || history.canUndo || history.canRedo) {
      dispatch(command, payload);
      return;
    }
    const current = store.getState().doc;
    const next = produce(current, (draft) => command.apply(draft, payload));
    if (next === current) return;
    store.setState((s) => ({ doc: next, revision: s.revision + 1, origin: 'load' }));
  }

  function markSaved(): void {
    store.setState({ dirty: false });
  }

  /**
   * B14: a hook run after every command (auto key writes keys there, so they undo with the edit; PERF8: in a second
   * produce over the command's result, joined into the same history entry).
   * Undo, redo and load apply patches directly and never run it.
   */
  function setAfterApply(hook: AfterApply | null): void {
    afterApply = hook;
  }

  /**
   * PERF8: runs before every dispatch, transaction step, undo, redo and load (the app flushes coalesced drag changes
   * there, so they land in order and inside their transaction). Must be re-entrant (it may dispatch).
   */
  function setBeforeChange(hook: (() => void) | null): void {
    beforeChange = hook;
  }

  return {
    store, dispatch, amend, undo, redo, load, markSaved, setAfterApply, setBeforeChange,
    transaction: { begin, commit, cancel, get active() { return transaction !== null; } },
  };
}

export type DocStore = ReturnType<typeof createDocStore>;

/** The app-wide document store. */
export const docs = createDocStore();

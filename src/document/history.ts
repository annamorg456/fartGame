// Undo/redo history over Immer patches (SPEC §4.4). Pure: no store, no clock (callers pass timestamps).
import type { Patch } from 'immer';

export interface HistoryEntry {
  label: string;
  /** Applying these redoes the change. */
  patches: Patch[];
  /** Applying these undoes the change. */
  inverse: Patch[];
  /** Consecutive entries with the same key inside the coalesce window merge into one. */
  coalesceKey?: string;
  at: number;
}

export const HISTORY_LIMIT = 200;
export const COALESCE_WINDOW_MS = 1000;

export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(private readonly limit = HISTORY_LIMIT) {}

  /**
   * Adds an entry. `merge` (CLIP2: the live contact re-fix) folds it into the latest entry whatever its key, so one
   * undo takes back the edit and the fix that followed it.
   */
  push(entry: HistoryEntry, merge = false): void {
    this.redoStack = [];
    const last = this.undoStack.at(-1);
    if (last && (merge || (entry.coalesceKey && last.coalesceKey === entry.coalesceKey && entry.at - last.at <= COALESCE_WINDOW_MS))) {
      this.undoStack[this.undoStack.length - 1] = {
        label: last.label,
        patches: [...last.patches, ...entry.patches],
        inverse: [...entry.inverse, ...last.inverse],
        coalesceKey: last.coalesceKey,
        at: entry.at,
      };
      return;
    }
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
  }

  /** Moves the latest entry to the redo stack and returns it (apply its `inverse`). */
  undo(): HistoryEntry | undefined {
    const entry = this.undoStack.pop();
    if (entry) this.redoStack.push(entry);
    return entry;
  }

  /** Moves the latest undone entry back and returns it (apply its `patches`). */
  redo(): HistoryEntry | undefined {
    const entry = this.redoStack.pop();
    if (entry) this.undoStack.push(entry);
    return entry;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | undefined {
    return this.undoStack.at(-1)?.label;
  }

  get redoLabel(): string | undefined {
    return this.redoStack.at(-1)?.label;
  }

  get size(): number {
    return this.undoStack.length;
  }
}

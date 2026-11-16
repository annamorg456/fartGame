// Garments still downloading per character (B7): the Clothes tab shows a small spinner on those slots. Runtime state,
// never saved.
import { create } from 'zustand';
import type { Id } from '../../document/types.ts';

interface PendingState {
  pending: Record<Id, readonly string[]>;
}

export const useOutfitPending = create<PendingState>()(() => ({ pending: {} }));

export const outfitPending = {
  set(id: Id, ids: readonly string[]): void {
    const prev = useOutfitPending.getState().pending[id] ?? [];
    if (prev.length === ids.length && prev.every((x, i) => x === ids[i])) return;
    useOutfitPending.setState((s) => {
      const { [id]: _old, ...rest } = s.pending;
      return { pending: ids.length > 0 ? { ...rest, [id]: [...ids] } : rest };
    });
  },
};

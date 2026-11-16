// PERF8 (SPEC §45.8): derived emitter lists (prank triggers, blanket releases) are rebuilt from the document, so
// their items are new objects after every change. This keeps the previous object for every item whose content is
// unchanged, so the memo'd emitter views skip the render and keep their spec. Same content, same pixels.
import { useMemo, useRef } from 'react';

export function useStableItems<T>(items: readonly T[], keyOf: (item: T) => string = (item) => JSON.stringify(item)): T[] {
  const cache = useRef(new Map<string, T>());
  return useMemo(() => {
    const next = new Map<string, T>();
    const out = items.map((item) => {
      const key = keyOf(item);
      const kept = next.get(key) ?? cache.current.get(key) ?? item;
      next.set(key, kept);
      return kept;
    });
    cache.current = next;
    return out;
    // keyOf is a pure content key: only the items matter.
  }, [items]);
}

// Mounted character runtimes by entity id, so characters can look at each other (SPEC §7.4) and QA tools can reach them.
// ANIME1 (SPEC §46.1): iteration is in id order, never in the order the characters finished loading (a race), so the
// systems that walk every character (contacts, soft furniture, subdivision, shadows) do the same work in every page.
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Id } from '../../document/types.ts';

const runtimes = new Map<Id, CharacterRuntime>();
let ordered: Array<[Id, CharacterRuntime]> | null = null;

export const characterRuntimes = {
  set(id: Id, runtime: CharacterRuntime | null): void {
    if (runtime) runtimes.set(id, runtime);
    else runtimes.delete(id);
    ordered = null;
  },
  get(id: Id): CharacterRuntime | undefined {
    return runtimes.get(id);
  },
  /** SMOOTH1: every mounted runtime (the subdivision driver), in id order. */
  entries(): IterableIterator<[Id, CharacterRuntime]> {
    ordered ??= [...runtimes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return ordered[Symbol.iterator]();
  },
};

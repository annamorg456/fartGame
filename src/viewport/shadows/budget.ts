// Shadow budget arithmetic (PERF2, SPEC §45.2; the allocation itself is LGT1's allocateShadows): what a light's map
// costs in shadow renders (a cube map is 6 renders, one per face), and the editor's stable allocation: the lights that
// keep castShadow (and so a shadow map and a sampler in every lit material) grow into a sticky union, so a light
// switching on or off, or dropping out of the budget, changes its shadow intensity instead of the number of shadowed
// lights, and no material recompiles. Pure.
import type { Id, LightType } from '../../document/types.ts';
import { isCubeShadow } from '../../rooms/lighting/lightEntity.ts';

/** Shadow renders one update of a light's map costs: a cube map 6 (one per face), any other map 1. */
export const shadowRenders = (type: LightType): number => (isCubeShadow(type) ? 6 : 1);

/** Shadow renders of one update of every map. */
export function totalShadowRenders(types: readonly LightType[]): number {
  let n = 0;
  for (const type of types) n += shadowRenders(type);
  return n;
}

/**
 * Most lights that keep a shadow map in the stable union. Each one is a shadow sampler in every lit material (skin
 * already uses about 8–10 of the 16 texture units on ANGLE D3D11), so the union stays small.
 */
export const STABLE_SHADOW_LIGHTS = 4;

/**
 * The lights that keep castShadow (stable allocation): every light in `previous` that still exists, plus each newly
 * allocated light. When the union is full, a new light evicts the oldest member that is not allocated now (one
 * recompile, the old behaviour); allocated lights never leave. `seed` (lights that could be shadowed later) only fills
 * free places, never evicts, so the union cannot cycle. The order is kept, so an unchanged union is equal.
 */
export function stableUnion(
  previous: readonly Id[], allocated: readonly Id[], exists: (id: Id) => boolean, seed: readonly Id[] = [],
  cap = STABLE_SHADOW_LIGHTS,
): Id[] {
  const out = previous.filter(exists);
  for (const id of allocated) {
    if (out.includes(id)) continue;
    if (out.length >= cap) {
      const evict = out.findIndex((member) => !allocated.includes(member));
      if (evict < 0) continue;
      out.splice(evict, 1);
    }
    out.push(id);
  }
  for (const id of seed) if (out.length < cap && !out.includes(id) && exists(id)) out.push(id);
  return out;
}

/** Pure: two id lists hold the same ids in the same order. */
export function sameIds(a: readonly Id[], b: readonly Id[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

// Stack solver (SPEC §29.2–§29.3): the stack structure of a scene (who is on whom, level numbers, depth limit) and the
// per-level resolution, evaluated bottom to top after the lower character is posed:
//   upperRoot = anchorBoneWorld × anchorLocal × T(contact) × T(offset) × R(placement) × inverse(seatPointLocal(upperPose))
// It is ATT1's attachment resolution (§33.1) with the anchor's bone as the target frame, so every level rides every
// motion of the base and is deterministic (all inputs are functions of t). Pure: three.js math only, no React.
import type { Matrix4 } from 'three';
import { type AttachGraph, type PlacementValues, resolutionOrder, wouldCycle } from '../interaction/attachment/model.ts';
import { resolveCharacterRoot } from '../interaction/attachment/resolve.ts';
import { stackAnchorFrame, type StackAnchor } from './anchors.ts';

type Id = string;
type Vec3 = [number, number, number];

/** Levels above the base a stack may have (§29.2: max depth 6). */
export const MAX_STACK_DEPTH = 6;

export interface StackLevel {
  /** The bottom character of the stack (not resting on a character). */
  base: Id;
  /** 0 for the base, 1 for the character on it, … */
  level: number;
}

/** The character `id` rests on (its attachment target is a character), or null. */
export function characterBelow(graph: AttachGraph, id: Id): Id | null {
  const entity = graph.entities[id];
  const target = entity?.kind === 'character' ? entity.attachment?.target : null;
  return target?.type === 'character' && graph.entities[target.id] ? target.id : null;
}

/**
 * Level and base of every character in a stack (a base with someone on it, or anyone resting on a character).
 * Characters in a loop (never stored: wouldCycle refuses it) are left out.
 */
export function stackLevels(graph: AttachGraph): Map<Id, StackLevel> {
  const out = new Map<Id, StackLevel>();
  for (const id of resolutionOrder(graph)) {
    const below = characterBelow(graph, id);
    if (below === null) continue;
    const under = out.get(below) ?? { base: below, level: 0 };
    if (!out.has(below)) out.set(below, under);
    out.set(id, { base: under.base, level: under.level + 1 });
  }
  return out;
}

/** The members of the stack `id` belongs to, base first, then by level (document key order within a level). */
export function stackMembers(graph: AttachGraph, id: Id): Array<{ id: Id; level: number }> {
  const levels = stackLevels(graph);
  const base = levels.get(id)?.base;
  if (!base) return [];
  return [...levels.entries()]
    .filter(([, l]) => l.base === base)
    .map(([member, l]) => ({ id: member, level: l.level }))
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));
}

/** How many levels rest on `id`, counting the tallest chain above it (0: nobody on it). */
export function heightAbove(graph: AttachGraph, id: Id): number {
  let best = 0;
  const seen = new Set<Id>([id]);
  const walk = (lower: Id, depth: number): void => {
    for (const [other, entity] of Object.entries(graph.entities)) {
      if (seen.has(other) || entity.kind !== 'character') continue;
      const t = entity.attachment?.target;
      if (t?.type !== 'character' || t.id !== lower) continue;
      seen.add(other);
      best = Math.max(best, depth);
      walk(other, depth + 1);
    }
  };
  walk(id, 1);
  return best;
}

/** Why `upper` cannot go onto `lower`, or null when it can (no self, no loop, depth limit with everyone above `upper`). */
export function stackRefusal(graph: AttachGraph, upper: Id, lower: Id): string | null {
  if (upper === lower) return 'A character cannot rest on itself';
  if (graph.entities[lower]?.kind !== 'character') return 'Not a character';
  if (wouldCycle(graph, upper, { type: 'character', id: lower })) return 'That would make a loop: the target already rests on this character';
  const below = stackLevels(graph).get(lower)?.level ?? 0;
  if (below + 1 + heightAbove(graph, upper) > MAX_STACK_DEPTH) return `A stack can be at most ${MAX_STACK_DEPTH} levels high`;
  return null;
}

export interface StackResolveInput {
  /** The anchor bone's world matrix on the posed lower character (its scale is removed in the resolution). */
  boneWorld: Matrix4;
  anchor: Pick<StackAnchor, 'bone' | 'offset' | 'rotation'>;
  placement: PlacementValues;
  /** The upper character's seat point for its pose, in its root space. */
  seatPoint: Vec3;
  /** Body-shape compensation in attach-frame space (compensation.ts). */
  contact?: Vec3 | undefined;
}

/** The upper character's root world matrix on a stack anchor. */
export function stackRoot(input: StackResolveInput, out?: Matrix4): Matrix4 {
  return resolveCharacterRoot({
    target: input.boneWorld, frame: stackAnchorFrame(input.anchor), placement: input.placement, seatPoint: input.seatPoint,
    contact: input.contact,
  }, out);
}

// "Add reactions to nearby characters" (SPEC §23.5, P2): after a fart event, every other character within R (default
// 3 m; stack neighbours first, then nearest first) gets a random reaction from the pool compatible with its base
// posture, delayed U(0.3, 1.2) s, plus the matching expression. Seeded: the same seed gives the same result; Reroll
// uses a new seed. Within one batch the picks avoid repeats until the compatible pool runs out, so the reactions look
// different. Pure; the app turns the plan into one undo step.
// Follow-up #44: a lying or boxed candidate only gets reactions that still suit it, on their head-safe layers
// (pool.ts reactionLayers): look around or the head-only cough, never the standing-authored arms.
import type { Posture } from '../../assets/manifest.ts';
import { hash01 } from '../../particles/hash.ts';
import type { PoseFamily } from '../fartPerformance/styles.ts';
import type { TimelineLayer } from '../timeline/model.ts';
import {
  compatibleReactions, type Enclosure, reaction, type ReactionBlocks, reactionBlocks, type ReactionBody, type ReactionDef, reactionLayers,
} from './pool.ts';

type Vec3 = readonly [number, number, number];

export const NEARBY_RADIUS = 3;

/** P6 (§22.6): the default radius for a fart of a size and linger (bigger, longer-hanging clouds reach farther). */
export function fartReactionRadius(size = 1, linger = 1): number {
  const r = NEARBY_RADIUS * Math.sqrt(Math.max(0.25, size)) * Math.sqrt(Math.max(0.25, linger));
  return Math.min(20, Math.max(0.5, Math.round(r * 2) / 2));
}
export const DELAY_RANGE = [0.3, 1.2] as const;
/** S3 (§29.7): stack neighbours of the farter feel it first. */
export const NEIGHBOUR_DELAY_RANGE = [0.2, 0.6] as const;
/** L2: members further up or down the farter's stack follow (0.2 s later per extra level). */
export const STACK_DELAY_RANGE = [0.6, 0.9] as const;
const STACK_LEVEL_STEP = 0.2;
/** L2: when stack members react, everyone else reacts after the farter's direct neighbours. */
export const AFTER_STACK_DELAY_RANGE = [0.65, 1.45] as const;

export interface NearbyCandidate {
  id: string;
  /** World position at the event time (character root, on the floor). */
  position: Vec3;
  /** Base posture at the reaction time (null: unknown, every reaction allowed). */
  posture: Posture | null;
  /** On the same stack as the farter (S1–S3): reacts first. */
  stackNeighbour?: boolean;
  /** L2: stack levels away from the farter (1 = directly above or below; absent: not on its stack). */
  stackRank?: number;
  /** Follow-up #44: the pose family at the reaction time ('box': crouched inside a box), when known. */
  family?: PoseFamily | null;
  /** Follow-up #44: shut in a hollow prop then (enclosure.ts enclosureAt). */
  enclosed?: Enclosure | null;
}

const bodyOf = (c: NearbyCandidate): ReactionBody => ({ posture: c.posture, family: c.family ?? null, enclosed: c.enclosed });

export interface NearbyOptions {
  sourceId: string;
  /** The farter's position. */
  source: Vec3;
  /** Event time (scene seconds). */
  t: number;
  seed: number;
  radius?: number;
}

export interface ReactionPlan {
  characterId: string;
  reaction: ReactionDef;
  /** The rows it plays on for this character (its own, or the head-safe ones on a lying or boxed body). */
  layers: readonly TimelineLayer[];
  delay: number;
  start: number;
  distance: number;
}

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Stack levels from the farter (1 = direct neighbour), or Infinity when not on its stack. */
const rankOf = (c: NearbyCandidate): number => c.stackRank ?? (c.stackNeighbour ? 1 : Infinity);

/** The reaction delay range of a candidate: direct neighbours first, then the rest of the stack, then everyone else. */
function delayRange(rank: number, stackReacts: boolean): readonly [number, number] {
  if (rank <= 1) return NEIGHBOUR_DELAY_RANGE;
  if (Number.isFinite(rank)) {
    const shift = STACK_LEVEL_STEP * (rank - 2);
    return [STACK_DELAY_RANGE[0] + shift, STACK_DELAY_RANGE[1] + shift];
  }
  return stackReacts ? AFTER_STACK_DELAY_RANGE : DELAY_RANGE;
}

/** Weighted pick from `pool` with a uniform `u` in [0, 1). */
function weightedPick(pool: readonly ReactionDef[], u: number): ReactionDef | undefined {
  const total = pool.reduce((s, r) => s + r.weight, 0);
  let x = u * total;
  for (const r of pool) {
    x -= r.weight;
    if (x < 0) return r;
  }
  return pool[pool.length - 1];
}

/** Who reacts, with what and when (no blocks yet). */
export function planNearbyReactions(candidates: readonly NearbyCandidate[], o: NearbyOptions): ReactionPlan[] {
  const radius = o.radius ?? NEARBY_RADIUS;
  const inRange = candidates
    .filter((c) => c.id !== o.sourceId)
    .map((c) => ({ c, d: distance(c.position, o.source) }))
    .filter(({ d }) => d <= radius + 1e-9)
    .sort((a, b) => Math.min(rankOf(a.c), 1e9) - Math.min(rankOf(b.c), 1e9) || a.d - b.d || a.c.id.localeCompare(b.c.id));
  const stackReacts = inRange.some(({ c }) => rankOf(c) <= 1);
  const used = new Set<string>();
  const plans: ReactionPlan[] = [];
  inRange.forEach(({ c, d }, i) => {
    const body = bodyOf(c);
    const compatible = compatibleReactions(body, true);
    if (compatible.length === 0) return;
    let pool = compatible.filter((r) => !used.has(r.id));
    if (pool.length === 0) pool = compatible;
    const reaction = weightedPick(pool, hash01(o.seed, i, 1));
    if (!reaction) return;
    used.add(reaction.id);
    const range = delayRange(rankOf(c), stackReacts);
    const delay = range[0] + hash01(o.seed, i, 2) * (range[1] - range[0]);
    const r3 = (v: number): number => Math.round(v * 1000) / 1000;
    plans.push({ characterId: c.id, reaction, layers: reactionLayers(reaction, body) ?? reaction.layers, delay: r3(delay), start: r3(o.t + delay), distance: d });
  });
  return plans;
}

/** BL3 (§38.2): the release reactions' radius (m) and stagger: the nearest faces react first. */
export const RELEASE_RADIUS = 2.5;
const RELEASE_FIRST = 0.15;
const RELEASE_STEP = 0.3;

/**
 * Reactions to a trapped-gas release (§38.2): the lifter gags first, then everyone else within RELEASE_RADIUS of the
 * opening, nearest first (each a little later), with a seeded pick from its posture's pool. Follow-up #44: a lying
 * lifter gags with the head only (the gag's standing arms would dive its trunk into the mattress).
 */
export function planReleaseReactions(candidates: readonly NearbyCandidate[], o: {
  lifterId: string | null; source: Vec3; t: number; seed: number; radius?: number;
}): ReactionPlan[] {
  const radius = o.radius ?? RELEASE_RADIUS;
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  const plans: ReactionPlan[] = [];
  const gag = reaction('gag');
  const lifter = o.lifterId ? candidates.find((c) => c.id === o.lifterId) : undefined;
  const gagLayers = lifter && gag ? reactionLayers(gag, bodyOf(lifter)) : null;
  if (lifter && gag && gagLayers?.length) {
    plans.push({ characterId: lifter.id, reaction: gag, layers: gagLayers, delay: RELEASE_FIRST, start: r3(o.t + RELEASE_FIRST), distance: distance(lifter.position, o.source) });
  }
  const others = candidates
    .filter((c) => c.id !== o.lifterId)
    .map((c) => ({ c, d: distance(c.position, o.source) }))
    .filter(({ d }) => d <= radius + 1e-9)
    .sort((a, b) => a.d - b.d || a.c.id.localeCompare(b.c.id));
  const used = new Set<string>();
  others.forEach(({ c, d }, i) => {
    const body = bodyOf(c);
    const compatible = compatibleReactions(body, true);
    if (compatible.length === 0) return;
    let pool = compatible.filter((r) => !used.has(r.id));
    if (pool.length === 0) pool = compatible;
    const picked = weightedPick(pool, hash01(o.seed, i, 3));
    if (!picked) return;
    used.add(picked.id);
    const delay = RELEASE_FIRST + RELEASE_STEP * (i + (lifter ? 1 : 0)) + 0.1 * hash01(o.seed, i, 4);
    plans.push({ characterId: c.id, reaction: picked, layers: reactionLayers(picked, body) ?? picked.layers, delay: r3(delay), start: r3(o.t + delay), distance: d });
  });
  return plans;
}

/** The blocks for a plan (one entry list per character, on the rows the plan chose). */
export function planBlocks(plans: readonly ReactionPlan[], o: {
  clipDuration: (clipId: string) => number | null; timelineDuration: number; newId: () => string;
}): Array<{ characterId: string } & ReactionBlocks> {
  return plans.map((p) => ({
    characterId: p.characterId,
    ...reactionBlocks(p.reaction, p.start, {
      clipDuration: o.clipDuration(p.reaction.clipId), timelineDuration: o.timelineDuration, newId: o.newId, layers: p.layers,
    }),
  }));
}

// Body adaptation for bed actions (SPEC §28.4, BL2), pure: from the body in bed space, how far to move the whole body
// so the torso rests on the mattress (pelvis contact) and the head reaches the pillow area, and how much to raise the
// head onto the pillow. Follow-up #44: the torso rests by its skin as posed now (bedRest.ts), as the contact solver
// rests lying bodies by their markers: the trunk's lowest point over the mattress sinks REST_SINK in. The torso capsules
// (§28.3) are the fallback: their abdomen and chest reach 5–8 cm under the back, so bodies rested by them floated
// 2–7 cm above the mattress (the head capsule's bottom matches the back of the skull within a few mm, so the pillow
// keeps it). Weights come from the action's adaptation windows; the viewport applies the result to the pelvis and
// upper spine (viewport/bed/bedAdaptation.ts), and plants the feet with the two-bone IK (interaction/ik/twoBone.ts).
import type { Capsule } from '../character/proxy/capsules.ts';
import type { BedSupport } from './model.ts';

/** The torso capsules sink this far into the mattress (the fallback without rest points). */
export const MATTRESS_SINK = 0.015;
/** Follow-up #44: the lowest rest point (skin) sinks this far into the mattress (the contact solver's SINK). */
export const REST_SINK = 0.01;
/** Largest corrections (metres): beyond these the clip is simply too far off for this body. */
const MAX_LIFT = 0.25;
const MAX_SHIFT = 0.25;
const MAX_HEAD_LIFT = 0.18;
const PILLOW_MARGIN = 0.06;

const TORSO = new Set(['pelvis', 'spine', 'chest']);

type Point = readonly [number, number, number];

export interface BedAdaptInput {
  /** The character's capsules in bed space. */
  capsules: readonly Capsule[];
  /** Follow-up #44: the trunk's skin points in bed space, posed now (bedRest.ts); without them, the torso capsules. */
  rest?: readonly Point[];
  support: BedSupport;
  weights: { pelvis: number; pillow: number };
}

export interface BedAdaptResult {
  /** Vertical move of the whole body (bed space Y). */
  lift: number;
  /** Move along the bed (bed space Z) so the head lies on the pillow area. */
  shiftZ: number;
  /** Extra rise of the head onto the pillow, after `lift` (made by bending the upper spine). */
  headLift: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const bottom = (c: Capsule): number => Math.min(c.a[1], c.b[1]) - c.radius;
const center = (c: Capsule): [number, number, number] => [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2, (c.a[2] + c.b[2]) / 2];

/** True when a point (bed space) is over the mattress footprint. */
export function overMattress(s: BedSupport, x: number, z: number): boolean {
  return Math.abs(x) <= s.width / 2 && Math.abs(z - s.centerZ) <= s.length / 2;
}

/**
 * How far the mattress surface lies under its top at a point (bed space): 0 inside, falling away over the rounded edge
 * (a quarter circle of `edgeRadius`: buttocks sitting on the edge rest on its curve); null off the mattress.
 */
export function edgeDrop(s: BedSupport, x: number, z: number): number | null {
  const d = Math.min(s.width / 2 - Math.abs(x), s.length / 2 - Math.abs(z - s.centerZ));
  if (d < 0) return null;
  const r = s.edgeRadius;
  if (d >= r) return 0;
  return r - Math.sqrt(Math.max(0, r * r - (r - d) * (r - d)));
}

/**
 * The height the body rests by (bed space, as if on the flat top) and how far that sinks in: of its rest points over
 * the mattress, the one lowest above the surface under it; else the lowest torso capsule over the mattress; null when
 * nothing of the body is over it.
 */
export function restingHeight({ capsules, rest, support }: Pick<BedAdaptInput, 'capsules' | 'rest' | 'support'>): { y: number; sink: number } | null {
  let y = Infinity;
  for (const p of rest ?? []) {
    if (p[1] - support.edgeRadius >= y) continue;
    const drop = edgeDrop(support, p[0], p[2]);
    if (drop !== null) y = Math.min(y, p[1] + drop);
  }
  if (Number.isFinite(y)) return { y, sink: REST_SINK };
  for (const c of capsules) {
    if (!TORSO.has(c.id)) continue;
    const [x, , z] = center(c);
    if (overMattress(support, x, z)) y = Math.min(y, bottom(c));
  }
  return Number.isFinite(y) ? { y, sink: MATTRESS_SINK } : null;
}

export function bedAdaptation({ capsules, rest, support, weights }: BedAdaptInput): BedAdaptResult {
  let lift = 0;
  if (weights.pelvis > 0) {
    const low = restingHeight({ capsules, rest, support });
    if (low) lift = clamp(support.top - low.sink - low.y, -MAX_LIFT, MAX_LIFT) * weights.pelvis;
  }
  let shiftZ = 0;
  let headLift = 0;
  const head = capsules.find((c) => c.id === 'head');
  if (head && weights.pillow > 0) {
    const p = support.pillowArea;
    const [x, , z] = center(head);
    const lo = p.minZ + PILLOW_MARGIN;
    const hi = p.maxZ - PILLOW_MARGIN;
    shiftZ = clamp(clamp(z, lo, hi) - z, -MAX_SHIFT, MAX_SHIFT) * weights.pillow;
    if (x >= p.minX && x <= p.maxX) {
      headLift = clamp(p.top - (bottom(head) + lift), -0.05, MAX_HEAD_LIFT) * weights.pillow;
    }
  }
  return { lift, shiftZ, headLift };
}

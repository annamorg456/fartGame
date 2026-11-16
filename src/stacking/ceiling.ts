// Stack height (SPEC §29.6, S2). The stack top shown in the Stack panel is measured on the posed skeleton (the top of
// the highest head capsule, `headTop`); planning (chaos stack, "Convert top to lying") needs it before anything is
// posed, so `estimateStackTop` predicts it level by level from the anchors' authored support heights and per-pose
// seat / head heights:
//   root(0) = base root height
//   anchor(L) = root(L−1) + supportHeight(anchor on L−1) × height(L−1)
//   root(L) = anchor(L) − seat(pose L) × height(L) + offsetY(L)
//   top = max over L of root(L) + head(pose L) × height(L)
// Pure: no three.js, no React.
import type { AttachmentPose } from '../interaction/attachment/model.ts';

type Sex = 'female' | 'male';

/** A free-standing character (no attachment pose). */
export type StackPose = AttachmentPose | 'stand';

export interface PoseMetrics {
  /** Height of the seat point (what touches the character below) above the root, at default height (m). */
  seat: number;
  /** Height of the top of the head above the root, at default height (m). */
  head: number;
}

/**
 * Per-pose seat and head heights of the default bodies (female 1.65 m, male 1.78 m), from the authored clips: the
 * anchors' support heights (B9 metadata) plus the neck-to-crown distance (~0.24 m); lying heads are the face height.
 */
export const POSE_METRICS: Readonly<Record<StackPose, Readonly<Record<Sex, PoseMetrics>>>> = {
  stand: { female: { seat: 0, head: 1.65 }, male: { seat: 0, head: 1.78 } },
  'stand-on': { female: { seat: 0, head: 1.65 }, male: { seat: 0, head: 1.78 } },
  lean: { female: { seat: 0, head: 1.6 }, male: { seat: 0, head: 1.72 } },
  sit: { female: { seat: 0.45, head: 1.28 }, male: { seat: 0.47, head: 1.36 } },
  'sit-cross-legged': { female: { seat: 0, head: 0.9 }, male: { seat: 0, head: 0.95 } },
  'sit-legs-dangling': { female: { seat: 0.62, head: 1.43 }, male: { seat: 0.62, head: 1.46 } },
  'crouch-inside': { female: { seat: 0, head: 0.95 }, male: { seat: 0, head: 1 } },
  'lay-back': { female: { seat: 0, head: 0.24 }, male: { seat: 0, head: 0.25 } },
  'lay-front': { female: { seat: 0.03, head: 0.27 }, male: { seat: 0.03, head: 0.28 } },
  'lay-side': { female: { seat: 0, head: 0.4 }, male: { seat: 0, head: 0.42 } },
  kneel: { female: { seat: 0, head: 0.82 }, male: { seat: 0, head: 0.88 } },
};

/** Lying poses (they keep a stack low; "Convert top to lying" uses them). */
export const LYING_POSES: ReadonlySet<StackPose> = new Set(['lay-back', 'lay-front', 'lay-side']);

const finite = (v: number | undefined, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Seat and head heights of a pose for a body (`height` = the body's height factor, 1 = default). */
export function poseMetrics(pose: StackPose, sex: Sex, height = 1): PoseMetrics {
  const m = POSE_METRICS[pose][sex];
  const h = finite(height, 1) > 0 ? finite(height, 1) : 1;
  return { seat: m.seat * h, head: m.head * h };
}

/** The anchor's support height for the lower character's sex (the other sex's value, then 0, when missing). */
export function supportFor(support: { female?: number | undefined; male?: number | undefined }, sex: Sex): number {
  const other: Sex = sex === 'female' ? 'male' : 'female';
  return finite(support[sex], finite(support[other], 0));
}

export interface EstimateLevel {
  pose: StackPose;
  sex: Sex;
  /** Body height factor (1 = default). */
  height?: number | undefined;
  /** Level ≥ 1: the support height of the anchor it rests on, for the lower character's sex, at default height. */
  support?: number | undefined;
  /** Placement offset along the anchor normal (m). */
  offsetY?: number | undefined;
}

export interface StackEstimate {
  /** Highest head point of the stack (m above the floor). */
  top: number;
  /** Root height of each level. */
  roots: number[];
  /** Head top of each level. */
  heads: number[];
}

/** The predicted stack top (levels[0] is the base, resting at `baseRoot`; each next level on the one before). */
export function estimateStackTop(baseRoot: number, levels: readonly EstimateLevel[]): StackEstimate {
  const roots: number[] = [];
  const heads: number[] = [];
  let top = -Infinity;
  levels.forEach((level, i) => {
    const m = poseMetrics(level.pose, level.sex, level.height);
    let root: number;
    if (i === 0) root = finite(baseRoot, 0);
    else {
      const below = levels[i - 1]!;
      const anchor = roots[i - 1]! + finite(level.support, 0) * (finite(below.height, 1) || 1);
      root = anchor - m.seat + finite(level.offsetY, 0);
    }
    roots.push(root);
    heads.push(root + m.head);
    top = Math.max(top, root + m.head);
  });
  return { top: levels.length > 0 ? top : finite(baseRoot, 0), roots, heads };
}

/** Index of the first level whose head is over `limit`, or −1. */
export function firstLevelOver(heads: readonly number[], limit: number): number {
  return heads.findIndex((h) => h > limit);
}

interface CapsuleLike {
  id: string;
  a: readonly [number, number, number] | number[];
  b: readonly [number, number, number] | number[];
  radius: number;
}

/** The highest point of a posed head (the 'head' proxy capsule's top), or null when the body has no head capsule. */
export function headTop(capsules: readonly CapsuleLike[]): number | null {
  const head = capsules.find((c) => c.id === 'head');
  if (!head) return null;
  return Math.max(head.a[1] ?? 0, head.b[1] ?? 0) + head.radius;
}

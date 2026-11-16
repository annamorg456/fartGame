// Stack presets (SPEC §29.2, S2): one-click piles and towers, planned from the base's clip and the clip library's
// stack anchors, seeded so a plan is reproducible (chaos stack: Reroll = a new seed). A plan is one level per
// character above the base, each on the level below: the anchor, the pose family and a messy-but-plausible placement
// (yaw, small offsets). Also "Convert top to lying" for the ceiling rule (§29.6): the fewest top levels that must lie
// down so the estimated top fits under the ceiling. Pure: no three.js, no React.
import type { AttachmentPose } from '../interaction/attachment/model.ts';
import { stackPoses, type StackAnchor } from './anchors.ts';
import { estimateStackTop, type EstimateLevel, LYING_POSES, type StackPose, supportFor } from './ceiling.ts';
import { refit, type StackCatalog, StackWork } from './reorder.ts';

type Id = string;
type Vec3 = [number, number, number];
type Sex = 'female' | 'male';

export const STACK_PRESET_IDS = ['pile-bed', 'couch-pile', 'dogpile', 'lap-tower', 'shoulder-tower', 'chaos'] as const;
export type StackPresetId = (typeof STACK_PRESET_IDS)[number];

export interface StackPresetDef {
  id: StackPresetId;
  label: string;
  title: string;
  /** What the base must be: lying on a bed, sitting on a seat, standing, face down, or anything with anchors. */
  base: 'bed' | 'seat' | 'stand' | 'face-down' | 'any';
}

export const STACK_PRESETS: readonly StackPresetDef[] = [
  { id: 'pile-bed', label: 'Pile on bed', title: 'Everyone lying on top of each other on the bed, alternating ±25°', base: 'bed' },
  { id: 'couch-pile', label: 'Couch pile', title: 'Laps on laps on the couch, the top one lying across', base: 'seat' },
  { id: 'dogpile', label: 'Dogpile', title: 'A face-down base, the others lying across in random directions', base: 'face-down' },
  { id: 'lap-tower', label: 'Lap tower', title: 'Each one sitting on the lap of the one below', base: 'seat' },
  { id: 'shoulder-tower', label: 'Shoulder tower', title: 'Each one sitting on the shoulders of the one below', base: 'stand' },
  { id: 'chaos', label: 'Chaos stack', title: 'Random compatible poses (Reroll for another one)', base: 'any' },
];

/** People a preset stacks (base included): 2–6 (SPEC §29.2: piles of up to 6). */
export const PRESET_MIN_PEOPLE = 2;
export const PRESET_MAX_PEOPLE = 6;

export interface PlannedLevel {
  anchor: string;
  pose: AttachmentPose;
  yawDeg: number;
  offset: Vec3;
}

export interface PlanMember {
  sex: Sex;
  /** Body height factor (1 = default). */
  height?: number | undefined;
}

export interface PlanInput {
  preset: StackPresetId;
  seed: number;
  /** members[0] is the base, then the characters to stack, bottom to top. */
  members: readonly PlanMember[];
  /** The clip the base plays in its base pose. */
  baseClip: string;
  catalog: StackCatalog;
  /** Root height of the base (m above the floor). */
  baseRoot?: number | undefined;
  /** Chaos stack: the estimated top stays under this (m). */
  limit?: number | undefined;
}

export interface StackPlan {
  levels: PlannedLevel[];
  /** Estimated stack top (m). */
  top: number;
}

/** Deterministic PRNG (mulberry32) in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = (Math.floor(Number.isFinite(seed) ? seed : 0) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (v: number, step = 0.1): number => {
  const x = Math.round(v / step) * step;
  return Object.is(x, -0) ? 0 : Number(x.toFixed(4));
};

type Anchors = ReadonlyArray<Pick<StackAnchor, 'id' | 'poses' | 'supportHeight'>>;

interface Choice {
  anchor: Pick<StackAnchor, 'id' | 'poses' | 'supportHeight'>;
  pose: AttachmentPose;
}

/** The first anchor (in `prefer` order, then any) offering one of `poses` with a clip for the sex. */
function pick(anchors: Anchors, prefer: readonly string[], poses: readonly AttachmentPose[], sex: Sex, catalog: StackCatalog, listed = true): Choice | null {
  const ordered = [...prefer.map((id) => anchors.find((a) => a.id === id)).filter((a): a is Anchors[number] => !!a), ...anchors];
  for (const anchor of ordered) {
    for (const pose of poses) {
      if (listed && !stackPoses(anchor).includes(pose)) continue;
      if (catalog.clip(pose, sex)) return { anchor, pose };
    }
  }
  return null;
}

/** Plans a preset; the plan may be shorter than asked when the anchors run out (or the ceiling, for chaos). */
export function planStackPreset(input: PlanInput): StackPlan {
  const { preset, members, catalog } = input;
  const rand = seededRandom(input.seed);
  const jitter = (amount: number): number => (rand() * 2 - 1) * amount;
  const levels: PlannedLevel[] = [];
  const est: EstimateLevel[] = [{ pose: catalog.family(input.baseClip) ?? 'stand', sex: members[0]?.sex ?? 'female', height: members[0]?.height }];
  let lowerClip = input.baseClip;
  const limit = input.limit ?? Infinity;
  for (let i = 1; i < members.length; i++) {
    const member = members[i]!;
    const below = members[i - 1]!;
    const anchors = catalog.anchors(lowerClip);
    const top = i === members.length - 1;
    let choice: Choice | null = null;
    let yawDeg = 0;
    let offset: Vec3 = [0, 0, 0];
    switch (preset) {
      case 'pile-bed':
        choice = pick(anchors, ['belly', 'back', 'chest'], ['lay-front', 'lay-back'], member.sex, catalog);
        yawDeg = (i % 2 === 1 ? 25 : -25) + jitter(5);
        offset = [jitter(0.03), 0, jitter(0.04)];
        break;
      case 'couch-pile':
        if (top && i >= 2) {
          choice = pick(anchors, ['lap'], ['lay-front'], member.sex, catalog, false);
          yawDeg = (rand() < 0.5 ? 90 : -90) + jitter(12);
        } else {
          choice = pick(anchors, ['lap'], ['sit'], member.sex, catalog);
          yawDeg = (i % 2 === 1 ? 1 : -1) * (10 + rand() * 15);
          offset = [jitter(0.06), 0, jitter(0.03)];
        }
        break;
      case 'dogpile':
        choice = pick(anchors, ['back', 'belly'], ['lay-front', 'lay-back'], member.sex, catalog);
        yawDeg = (rand() < 0.65 ? (rand() < 0.5 ? 90 : -90) : (rand() < 0.5 ? 0 : 180)) + jitter(25);
        offset = [jitter(0.05), 0, jitter(0.05)];
        break;
      case 'lap-tower':
        choice = pick(anchors, ['lap'], ['sit'], member.sex, catalog);
        yawDeg = jitter(4);
        offset = [jitter(0.01), 0, 0];
        break;
      case 'shoulder-tower':
        choice = pick(anchors, ['shoulders'], ['sit'], member.sex, catalog);
        yawDeg = jitter(3);
        break;
      case 'chaos':
        choice = chaosChoice(anchors, member.sex, catalog, rand, !top, (c) => {
          const next = estimateStackTop(input.baseRoot ?? 0, [...est, level(c, member, below)]);
          return next.top <= limit;
        });
        yawDeg = jitter(35);
        offset = [jitter(0.05), 0, jitter(0.05)];
        break;
    }
    if (!choice) break;
    levels.push({ anchor: choice.anchor.id, pose: choice.pose, yawDeg: round(yawDeg), offset: offset.map((v) => round(v, 0.001)) as Vec3 });
    est.push(level(choice, member, below));
    lowerClip = catalog.clip(choice.pose, member.sex) ?? '';
  }
  return { levels, top: estimateStackTop(input.baseRoot ?? 0, est).top };
}

function level(choice: Choice, member: PlanMember, below: PlanMember): EstimateLevel {
  return { pose: choice.pose, sex: member.sex, height: member.height, support: supportFor(choice.anchor.supportHeight, below.sex) };
}

/** A random (anchor, pose) pair; below the top, poses whose clip offers anchors (the stack goes on) come first. */
function chaosChoice(anchors: Anchors, sex: Sex, catalog: StackCatalog, rand: () => number, continues: boolean, fits: (c: Choice) => boolean): Choice | null {
  const all: Choice[] = [];
  for (const anchor of anchors) for (const pose of stackPoses(anchor)) if (catalog.clip(pose, sex)) all.push({ anchor, pose });
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  const goesOn = (c: Choice): boolean => catalog.anchors(catalog.clip(c.pose, sex) ?? '').length > 0;
  const ordered = continues ? [...all.filter(goesOn), ...all.filter((c) => !goesOn(c))] : all;
  return ordered.find(fits) ?? null;
}

// ---- The live stack: its main chain, its estimate, "Convert top to lying" ----

/** The base and, from it upward, the character with the tallest stack above (the chain the top is on). */
export function mainChain(work: StackWork, base: Id): Id[] {
  const tallest = (id: Id, depth: number): number => (depth > 16 ? 0 : Math.max(0, ...work.uppers(id).map((u) => 1 + tallest(u, depth + 1))));
  const chain = [base];
  for (let cur = base; chain.length < 17;) {
    const ups = work.uppers(cur);
    if (ups.length === 0) break;
    const next = ups.reduce((best, u) => (tallest(u, 0) > tallest(best, 0) ? u : best), ups[0]!);
    chain.push(next);
    cur = next;
  }
  return chain;
}

export type HeightOf = (id: Id) => number | undefined;

/** The estimated top of a chain as the work has it now. */
export function estimateChain(work: StackWork, chain: readonly Id[], baseRoot: number, heightOf: HeightOf = () => 1): number {
  const levels: EstimateLevel[] = chain.map((id, i) => {
    const pose: StackPose = work.pose(id);
    const below = i > 0 ? chain[i - 1]! : null;
    const anchorId = work.slot(id).attachment?.anchor;
    const anchor = below ? work.catalog.anchors(work.slot(below).clipId).find((a) => a.id === anchorId) : undefined;
    return {
      pose, sex: work.sex(id), height: heightOf(id),
      support: anchor && below ? supportFor(anchor.supportHeight, work.sex(below)) : 0,
      offsetY: i > 0 ? work.slot(id).attachment?.offset[1] ?? 0 : 0,
    };
  });
  return estimateStackTop(baseRoot, levels).top;
}

export interface ConvertPlan {
  work: StackWork;
  /** How many top levels lie down now. */
  converted: number;
  top: number;
  fits: boolean;
}

/**
 * "Convert top to lying" (§29.6 b): the fewest top levels of the main chain that lie face down so the estimated top
 * (+ `correction`, the live top minus the estimate of the stack as it is) is at most `limit`. The lowest converted
 * level lies on its anchor (across it, +90°, when the anchor offers no lying pose: a sack over the shoulders); the
 * ones above lie on the back of the one below, alternating ±25°. Null when the chain has no level above the base.
 */
export function planConvertTop(
  view: StackWork['view'], catalog: StackCatalog, base: Id, limit: number, baseRoot: number, correction = 0, heightOf: HeightOf = () => 1,
): ConvertPlan | null {
  const chain = mainChain(new StackWork(view, catalog), base);
  if (chain.length < 2) return null;
  let last: ConvertPlan | null = null;
  for (let n = 1; n < chain.length; n++) {
    const work = new StackWork(view, catalog);
    const first = chain.length - n;
    let ok = true;
    for (let k = first; k < chain.length && ok; k++) {
      const id = chain[k]!;
      const sex = work.sex(id);
      const s = work.slot(id);
      if (!s.attachment) {
        ok = false;
        break;
      }
      let anchor = s.attachment.anchor;
      let yaw = s.attachment.rotationDeg.yaw;
      let pose: AttachmentPose = 'lay-front';
      if (k === first) {
        const def = catalog.anchors(work.slot(chain[k - 1]!).clipId).find((a) => a.id === anchor);
        const lying = def ? stackPoses(def).find((p) => LYING_POSES.has(p) && catalog.clip(p, sex)) : undefined;
        if (lying) pose = lying;
        else yaw += 90;
      } else {
        const def = catalog.anchors(work.slot(chain[k - 1]!).clipId);
        anchor = def.find((a) => a.id === 'back')?.id ?? def.find((a) => stackPoses(a).includes('lay-front'))?.id ?? anchor;
        yaw = (k - first) % 2 === 1 ? 25 : -25;
      }
      const clipId = catalog.clip(pose, sex);
      if (!clipId) {
        ok = false;
        break;
      }
      work.set(id, { attachment: { ...s.attachment, anchor, pose, clipId, offset: [0, 0, 0], rotationDeg: { yaw, pitch: 0, roll: 0 } }, clipId });
    }
    if (!ok) break;
    refit(work, base);
    const top = estimateChain(work, chain, baseRoot, heightOf) + correction;
    last = { work, converted: n, top, fits: top <= limit };
    if (last.fits) return last;
  }
  return last;
}

/** True when a pose keeps a stack low (lying). */
export function isLying(pose: StackPose): boolean {
  return LYING_POSES.has(pose);
}

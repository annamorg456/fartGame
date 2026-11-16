// Body-shape compensation of a stack level (SPEC §29.4): the contact offset along the anchor normal. The stack anchors
// are authored on the nominal body surface (§30.3), so a level only moves by how much the bodies differ from the
// neutral body at the same height: the lower character's capsule at the anchor (broad: up, slim: down) plus, for upper
// poses whose seat point is the clip's nominal point, the upper seat capsule's radius change. Recomputed from the live
// capsules, so it follows body edits and pose changes. Pure: no three.js, no React.
import { DEFAULT_BODY, type BodyParams, type Sex } from '../character/body/params.ts';
import { type Capsule, capsuleDistance, capsuleRadii } from '../character/proxy/capsules.ts';

type Vec3 = [number, number, number];

/** Capsules that can carry someone (the trunk and the legs; arms and the head rest on top of things, not under them). */
export const SUPPORT_CAPSULES: readonly string[] = ['pelvis', 'spine', 'chest', 'thigh_l', 'thigh_r', 'shin_l', 'shin_r'];

/** Bound of the compensation (m): extreme bodies may intersect a little (accepted, §17), never jump away. */
export const MAX_COMPENSATION = { below: -0.1, above: 0.15 } as const;

/** Capsule radii of the neutral body at the same height (the body the anchors were authored on). */
export function neutralRadii(body: Pick<BodyParams, 'height'>, sex: Sex): Record<string, number> {
  return capsuleRadii({ ...DEFAULT_BODY, height: body.height }, sex);
}

/** The capsule whose surface is nearest to `point` among `ids` (all when omitted), or null. */
export function nearestCapsule(capsules: readonly Capsule[], point: Vec3, ids?: readonly string[]): Capsule | null {
  let best: Capsule | null = null;
  let bestD = Infinity;
  for (const c of capsules) {
    if (ids && !ids.includes(c.id)) continue;
    const d = Math.abs(capsuleDistance(c, point));
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

/** How much thicker (positive) or thinner the body is than the neutral one at the capsule nearest to `point`. */
export function surfaceDelta(capsules: readonly Capsule[], neutral: Readonly<Record<string, number>>, point: Vec3, ids: readonly string[] = SUPPORT_CAPSULES): number {
  const c = nearestCapsule(capsules, point, ids);
  if (!c) return 0;
  const base = neutral[c.id];
  return base === undefined ? 0 : c.radius - base;
}

export interface StackContactInput {
  /** The anchor point in world. */
  anchor: Vec3;
  /** The lower character's live capsules (world) and its neutral radii. */
  lower: readonly Capsule[];
  lowerNeutral: Readonly<Record<string, number>>;
  /** The upper seat capsule's radius and neutral radius (compensatedSeatCapsule), when the pose needs it. */
  upper?: { radius: number; neutral: number } | null | undefined;
}

const round = (v: number): number => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
};

/** The contact offset in attach-frame space ([0, along the normal, 0]), bounded. */
export function stackContact(input: StackContactInput): Vec3 {
  const lower = surfaceDelta(input.lower, input.lowerNeutral, input.anchor);
  const upper = input.upper ? input.upper.radius - input.upper.neutral : 0;
  const d = Math.min(MAX_COMPENSATION.above, Math.max(MAX_COMPENSATION.below, lower + upper));
  return [0, round(d), 0];
}

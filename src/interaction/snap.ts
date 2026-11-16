// Snapping (SPEC §8.2, B10): while a character is dragged, the free anchors within 0.6 m of its pelvis highlight and
// the nearest one is "hot"; dropping on it runs one compound command (document/commands/snapToAnchor.ts). Pure: the
// viewport passes the anchors already in world space.
import { type AttachmentPose, createAttachment, type Attachment } from './attachment/model.ts';
import { type AnchorDef, type AnchorParent, anchorTarget, familyOnAnchor, type ClipFamilyInfo } from './anchors.ts';

type Vec3 = [number, number, number];

/** Highlight radius around the pelvis (horizontal distance, metres). */
export const SNAP_RADIUS = 0.6;

/** An anchor placed in the world (the viewport computes `world` from the owner's world matrix). */
export interface WorldAnchor {
  parent: AnchorParent;
  /** 'room' or the owner entity id (occupancy key prefix). */
  owner: string;
  anchor: AnchorDef;
  /** The anchor point in world space. */
  world: Vec3;
  /** The facing in world space (horizontal, unit). */
  forward: Vec3;
}

export interface SnapCandidates<T extends WorldAnchor = WorldAnchor> {
  /** Free anchors within the radius, nearest first. */
  near: T[];
  hot: T | null;
}

/** Horizontal distance (anchors sit lower than a standing pelvis, so height is ignored). */
export function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

/** Free anchors near the pelvis, nearest first; the first is hot. */
export function snapCandidates<T extends WorldAnchor>(free: readonly T[], pelvis: Vec3, radius = SNAP_RADIUS): SnapCandidates<T> {
  const near = free
    .map((a) => ({ a, d: horizontalDistance(a.world, pelvis) }))
    .filter((x) => x.d <= radius)
    .sort((x, y) => x.d - y.d || x.a.anchor.id.localeCompare(y.a.anchor.id))
    .map((x) => x.a);
  return { near, hot: near[0] ?? null };
}

/** The nearest free anchor to a point with no radius limit (a taken seat sends the next character to the nearest free one). */
export function nearestFree<T extends WorldAnchor>(free: readonly T[], from: Vec3, filter?: (a: T) => boolean): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const a of free) {
    if (filter && !filter(a)) continue;
    const d = horizontalDistance(a.world, from);
    if (d < bestD) {
      best = a;
      bestD = d;
    }
  }
  return best;
}

/**
 * The attachment a snap writes (§8.2 + §33.1): target = the anchor's owner, anchor = its id, the clip's pose family,
 * zero placement, followTarget on. `clip` is the chosen clip (default: the anchor's first available pose).
 */
export function snapAttachment(parent: AnchorParent, anchor: AnchorDef, clip: ClipFamilyInfo): Attachment {
  const { target, anchor: anchorId } = anchorTarget(parent, anchor.id);
  const family: AttachmentPose = familyOnAnchor(anchor, clip);
  return { ...createAttachment(target, family, undefined, anchorId), clipId: clip.id };
}

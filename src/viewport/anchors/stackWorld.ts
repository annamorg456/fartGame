// Stack anchors in the live scene (SPEC §29, S1): the anchors each character offers in the pose it plays now (clip
// metadata), placed in world on its posed bones (drag highlights, "Stack onto"), the frame a stack level resolves
// against, and the level's body-shape compensation from the live proxy capsules. No React.
import { useAssets } from '../../app/assets.ts';
import type { AssetEntry } from '../../assets/manifest.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { anchorKey, isPredefined, occupants } from '../../interaction/anchors.ts';
import type { Attachment, AutoFrame } from '../../interaction/attachment/model.ts';
import { type ClipAnchors, findStackAnchor, placeStackAnchor, type StackAnchor, stackAnchorFrame, type StackWorldAnchor } from '../../stacking/anchors.ts';
import { neutralRadii, stackContact } from '../../stacking/compensation.ts';
import { compensatedSeatCapsule } from '../../stacking/seatPoints.ts';
import { stackRefusal } from '../../stacking/solver.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

type Vec3 = [number, number, number];

function clipEntry(id: string | undefined): AssetEntry | undefined {
  return id ? useAssets.getState().registry?.get(id) : undefined;
}

function asClipAnchors(entry: AssetEntry | undefined): ClipAnchors | undefined {
  return entry?.clip ? { id: entry.id, anchors: entry.clip.anchors } : undefined;
}

type PostureClip = ClipAnchors & { posture: string; order: number };

let allClips: { registry: unknown; list: PostureClip[] } | null = null;

/** Every clip that declares stack anchors, in library order (cached per registry). */
function clipsWithAnchors(): PostureClip[] {
  const registry = useAssets.getState().registry;
  if (allClips?.registry === registry) return allClips.list;
  const list = (registry?.ofType('clip') ?? [])
    .filter((e) => (e.clip?.anchors?.length ?? 0) > 0)
    .map((e) => ({ id: e.id, anchors: e.clip?.anchors, posture: e.clip?.posture ?? '', order: e.clip?.order ?? 0 }))
    .sort((a, b) => a.order - b.order);
  allClips = { registry, list };
  return list;
}

/**
 * The clips that say which anchors a character offers: the one playing now, then its document clips, then the first
 * clip of the same posture that declares anchors (the standing idle has none: standing anchors come from the neutral
 * stand; the anchors are bone-relative, so they fit any clip of that posture).
 */
function preferredClips(doc: SceneDoc, characterId: Id): Array<ClipAnchors | undefined> {
  const entity = doc.entities[characterId];
  const runtime = characterRuntimes.get(characterId);
  const playing = runtime?.clip ? { id: runtime.clipId, anchors: runtime.clip.anchors } : undefined;
  const posture = runtime?.clip?.posture ?? (entity?.kind === 'character' ? clipEntry(entity.pose.clipId)?.clip?.posture : undefined);
  const samePosture = posture ? clipsWithAnchors().find((c) => c.posture === posture) : undefined;
  if (entity?.kind !== 'character') return [playing, samePosture];
  return [playing, asClipAnchors(clipEntry(entity.attachment?.clipId)), asClipAnchors(clipEntry(entity.pose.clipId)), samePosture];
}

/** The stack anchors a character offers in the pose it plays now (empty for non-stackable poses). */
export function stackAnchorsOf(doc: SceneDoc, characterId: Id): readonly StackAnchor[] {
  for (const clip of preferredClips(doc, characterId)) if (clip?.anchors?.length) return clip.anchors;
  return [];
}

/** The definition of the stack anchor an attachment points at, or null (not a character target, 'auto', unknown id). */
export function stackAnchorOf(doc: SceneDoc, attachment: Pick<Attachment, 'target' | 'anchor'>): StackAnchor | null {
  if (attachment.target.type !== 'character' || !isPredefined(attachment.anchor)) return null;
  return findStackAnchor(attachment.anchor, preferredClips(doc, attachment.target.id), clipsWithAnchors());
}

/** The stack anchor's frame in its bone's space (the bone is in `frame.bone`), or null. */
export function stackFrameOf(doc: SceneDoc, attachment: Attachment): AutoFrame | null {
  const anchor = stackAnchorOf(doc, attachment);
  return anchor ? stackAnchorFrame(anchor) : null;
}

/**
 * Every free stack anchor `self` could go onto, placed in world: visible characters other than `self`, not resting on
 * `self` (loops) and below the depth limit, anchors no other character holds.
 */
export function freeStackAnchors(doc: SceneDoc, self: Id): StackWorldAnchor[] {
  const taken = new Set(occupants(doc, self).keys());
  const out: StackWorldAnchor[] = [];
  for (const id of doc.order) {
    const entity = doc.entities[id];
    if (id === self || entity?.kind !== 'character' || !entity.visible) continue;
    if (stackRefusal(doc, self, id)) continue;
    const runtime = characterRuntimes.get(id);
    if (!runtime) continue;
    for (const anchor of stackAnchorsOf(doc, id)) {
      if (taken.has(anchorKey({ type: 'character', id }, anchor.id))) continue;
      const bone = runtime.boneWorld(anchor.bone);
      if (!bone) continue;
      bone.updateWorldMatrix(true, false);
      out.push(placeStackAnchor(id, anchor, bone.matrixWorld));
    }
  }
  return out;
}

/**
 * The body-shape compensation of a stack level (§29.4) in attach-frame space: the lower character's capsule at the
 * anchor (vs the neutral body) plus the upper seat capsule for nominal seat points. Zero before the bodies are built.
 */
export function stackContactOf(doc: SceneDoc, entity: CharacterEntity): Vec3 {
  const attachment = entity.attachment;
  if (!attachment || attachment.target.type !== 'character') return [0, 0, 0];
  const lowerEntity = doc.entities[attachment.target.id];
  const anchor = stackAnchorOf(doc, attachment);
  const lower = characterRuntimes.get(attachment.target.id);
  if (!anchor || !lower || lowerEntity?.kind !== 'character') return [0, 0, 0];
  const bone = lower.boneWorld(anchor.bone);
  if (!bone) return [0, 0, 0];
  bone.updateWorldMatrix(true, false);
  const world = placeStackAnchor(lowerEntity.id, anchor, bone.matrixWorld).world;
  const seatCapsule = compensatedSeatCapsule(attachment.pose);
  const upperRuntime = characterRuntimes.get(entity.id);
  let upper: { radius: number; neutral: number } | null = null;
  if (seatCapsule && upperRuntime) {
    const radius = upperRuntime.proxy.radius(seatCapsule);
    const neutral = neutralRadii(entity.body, entity.source.sex)[seatCapsule];
    if (radius !== undefined && neutral !== undefined) upper = { radius, neutral };
  }
  return stackContact({
    anchor: world, lower: lower.proxy.capsules(), lowerNeutral: neutralRadii(lowerEntity.body, lowerEntity.source.sex), upper,
  });
}

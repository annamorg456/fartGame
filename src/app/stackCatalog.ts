// The stack planners' view of the app (SPEC §29, S2): the clip library as a StackCatalog (anchors per clip, family
// clips per sex), the document as a StackView, the live stack top measured on the posed skeletons, the room's
// ceiling, and the furniture spots a preset base can take (a free lie anchor on a bed, a free seat).
import { Vector3 } from 'three';
import type { AssetEntry } from '../assets/manifest.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Id, PropEntity, SceneDoc } from '../document/types.ts';
import { anchorKey, occupants } from '../interaction/anchors.ts';
import { type AttachmentPose, isAttachmentPose } from '../interaction/attachment/model.ts';
import { roomCeilingHeight } from '../rooms/ceiling.ts';
import type { StackAnchor } from '../stacking/anchors.ts';
import { headTop, poseMetrics } from '../stacking/ceiling.ts';
import { type StackCatalog, type StackView, StackWork } from '../stacking/reorder.ts';
import { stackLevels } from '../stacking/solver.ts';
import { rootOf } from '../viewport/objects.ts';
import { characterRuntimes } from '../viewport/views/characterRuntimes.ts';
import { clipsForSex } from './anchorActions.ts';
import { useAssets } from './assets.ts';
import { familyClip } from './attachmentActions.ts';
import { isBed, isCouch } from './blanketActions.ts';

export const doc = (): SceneDoc => docs.store.getState().doc;

function registry() {
  return useAssets.getState().registry;
}

let postureCache: { registry: unknown; byPosture: Map<string, readonly StackAnchor[]> } | null = null;

/** The first anchors declared per posture (standing idles have none: they get the neutral stand's). */
function postureAnchors(posture: string): readonly StackAnchor[] {
  const reg = registry();
  if (postureCache?.registry !== reg) {
    const byPosture = new Map<string, readonly StackAnchor[]>();
    const clips = (reg?.ofType('clip') ?? []).filter((e) => (e.clip?.anchors?.length ?? 0) > 0)
      .sort((x, y) => (x.clip?.order ?? 0) - (y.clip?.order ?? 0));
    for (const e of clips) if (e.clip?.posture && !byPosture.has(e.clip.posture)) byPosture.set(e.clip.posture, e.clip.anchors ?? []);
    postureCache = { registry: reg, byPosture };
  }
  return postureCache.byPosture.get(posture) ?? [];
}

export const stackCatalog: StackCatalog = {
  anchors(clipId) {
    const clip = registry()?.get(clipId)?.clip;
    if (clip?.anchors?.length) return clip.anchors;
    return postureAnchors(clip?.posture ?? '');
  },
  clip(pose, sex) {
    const id = familyClip(pose, sex);
    return clipsForSex(sex).has(id) ? id : null;
  },
  has(clipId, sex) {
    return clipsForSex(sex).has(clipId);
  },
  family(clipId) {
    const family = registry()?.get(clipId)?.clip?.family;
    return isAttachmentPose(family) ? family : null;
  },
};

export function stackView(extra: readonly CharacterEntity[] = []): StackView {
  const d = doc();
  return extra.length === 0 ? (d as unknown as StackView) : { entities: { ...d.entities, ...Object.fromEntries(extra.map((c) => [c.id, c])) } } as unknown as StackView;
}

export function newWork(extra: readonly CharacterEntity[] = []): StackWork {
  return new StackWork(stackView(extra), stackCatalog);
}

export function character(id: Id | undefined): CharacterEntity | undefined {
  const e = id ? doc().entities[id] : undefined;
  return e?.kind === 'character' ? e : undefined;
}

export const heightOf = (id: Id): number => character(id)?.body.height ?? 1;

/** The base of the stack a character is in (itself when nobody is below it). */
export function stackBaseOf(id: Id): Id {
  return stackLevels(doc()).get(id)?.base ?? id;
}

/** The members of a stack (base first), or [] when `id` is in none. */
export function stackMemberIds(id: Id): Id[] {
  const levels = stackLevels(doc());
  const base = levels.get(id)?.base;
  if (!base) return [];
  return [...levels.entries()].filter(([, l]) => l.base === base).sort((x, y) => x[1].level - y[1].level).map(([m]) => m);
}

/** The room's ceiling height (m), or null without a room. */
export function ceilingHeight(): number | null {
  const room = doc().room;
  return room ? roomCeilingHeight(registry()?.get(room.assetId)?.room ?? {}) : null;
}

const v = new Vector3();

/** The live stack top (m): the highest head of the stack's members on the posed skeletons; null before they exist. */
export function liveStackTop(base: Id): number | null {
  const ids = stackMemberIds(base);
  let top: number | null = null;
  for (const id of ids.length > 0 ? ids : [base]) {
    const h = characterRuntimes.get(id) ? headTop(characterRuntimes.get(id)!.proxy.capsules()) : null;
    if (h !== null) top = Math.max(top ?? -Infinity, h);
  }
  return top;
}

/** The base's root height now (m above the floor). */
export function liveRootHeight(id: Id): number {
  const root = rootOf(id);
  return root ? root.getWorldPosition(v).y : 0;
}

// ---- Furniture spots for a preset base ----

export interface FurnitureSpot {
  prop: PropEntity;
  anchor: string;
  /** Height of the anchor (m above the floor). */
  height: number;
}

function assetOf(prop: PropEntity): AssetEntry | undefined {
  return registry()?.get(prop.assetId);
}

/** A free anchor of a prop of one type ('lie_back' on a bed, 'sit' on a seat), the middle one first. */
export function freeSpotOn(prop: PropEntity, type: 'lie_back' | 'sit', except?: Id): FurnitureSpot | null {
  const taken = occupants(doc(), except);
  const anchors = (assetOf(prop)?.anchors ?? []).filter((a) => a.type === type && !taken.has(anchorKey({ type: 'object', id: prop.id }, a.id)))
    .sort((x, y) => Math.abs(x.position[0]) - Math.abs(y.position[0]));
  const a = anchors[0];
  if (!a) return null;
  return { prop, anchor: a.id, height: prop.transform.position[1] + a.position[1] * (prop.transform.scale[1] || 1) };
}

/** The nearest bed (lie) or seat (couches first for `couch`) with a free spot, from a character's position. */
export function nearestSpot(from: Id, kind: 'bed' | 'couch' | 'seat'): FurnitureSpot | null {
  const d = doc();
  const p = character(from)?.transform.position ?? [0, 0, 0];
  const props = Object.values(d.entities).filter((e): e is PropEntity => e.kind === 'prop')
    .filter((e) => (kind === 'bed' ? isBed(e) : kind === 'couch' ? isCouch(e) : true))
    .sort((x, y) => Math.hypot(x.transform.position[0] - p[0], x.transform.position[2] - p[2]) - Math.hypot(y.transform.position[0] - p[0], y.transform.position[2] - p[2]));
  for (const prop of props) {
    const spot = freeSpotOn(prop, kind === 'bed' ? 'lie_back' : 'sit', from);
    if (spot) return spot;
  }
  return null;
}

/** The base's root height on a furniture spot in a pose (the seat point on the anchor). */
export function spotRoot(spot: FurnitureSpot, pose: AttachmentPose, sex: 'female' | 'male', height = 1): number {
  return spot.height - poseMetrics(pose, sex, height).seat;
}

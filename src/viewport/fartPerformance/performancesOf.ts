// QR6 (SPEC §43.6): a character's fart performances (animation/fartPerformance) from the raw document: per fart
// marker on its Events row, the pose family at the marker (attachment, else the base clip), who is near enough to blame
// (other characters within NEAR_M at the marker, nearest first), the plan and its derived blocks. Gestures are chosen
// for the family, the seat's room beside the hips (the seat anchor's occupancy radius; none on another character) and
// the clip's own compatible bases (follow-up #44). Markers whose performance was converted to editable blocks, or
// switched off, give none. Cached until the document's tracks, entities, the duration or the clip library change. Used
// by the character view (derived blocks), the Fit layer (its arms fade under the gestures) and the timeline (ghosts,
// "Convert to editable"). No React.
import { useAssets } from '../../app/assets.ts';
import { crossArmsVariant } from '../../animation/life/pool.ts';
import { convertedEvents, type LayerBlocks, performanceBlocks, withPerformances } from '../../animation/fartPerformance/blocks.ts';
import { suitsFromBases } from '../../animation/fartPerformance/gestures.ts';
import { type PerformancePlan, performancePlan, poseFamily } from '../../animation/fartPerformance/plan.ts';
import { evaluateEntity } from '../../animation/timeline/evaluate.ts';
import type { ClipBlock, SceneEvent } from '../../animation/timeline/model.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { scaledPosture } from '../../animation/polish/posture.ts';
import { polishOf } from '../../animation/polish/settings.ts';
import { transitionBlocks } from '../../animation/polish/transitions.ts';
import { anchorOf } from '../anchors/anchorWorld.ts';
import { transitionsOf } from '../polish/transitionsOf.ts';
import { canFart } from '../../interaction/pranks/fartRule.ts';

/** Other characters within this distance (m) at the marker can be blamed or wafted at. */
export const NEAR_M = 4;

export interface Performance {
  event: SceneEvent;
  plan: PerformancePlan;
  layers: LayerBlocks;
}

interface Entry {
  tracks: unknown;
  entities: unknown;
  duration: number;
  registry: unknown;
  list: Performance[];
  key: string;
}

const cache = new Map<Id, Entry>();
const NONE: Performance[] = [];

const clipOf = (clipId: string) => useAssets.getState().registry?.get(clipId)?.clip;

/** The base clip at t: the strongest base block there (stored or a derived transition), else the shown pose clip. */
function baseClipAt(base: readonly ClipBlock[], fallback: string, t: number): string {
  let best: ClipBlock | null = null;
  for (const b of base) if (t >= b.start && t < b.start + b.length && b.weight > (best?.weight ?? 0)) best = b;
  return best?.clipId ?? fallback;
}

/** Seated: the room beside the hips (m; the seat anchor's occupancy radius, 0 on another character, null = unknown). */
function seatRoomOf(raw: SceneDoc, attachment: Attachment | null | undefined): number | null {
  if (!attachment) return null;
  if (attachment.target.type === 'character') return 0;
  return anchorOf(raw, attachment)?.occupancyRadius ?? null;
}

function nearOf(raw: SceneDoc, id: Id, t: number): string[] {
  const self = raw.entities[id];
  if (!self) return [];
  const p = evaluateEntity(self, raw.timeline.tracks[id], t).transform.position;
  const out: Array<{ id: Id; d: number }> = [];
  for (const e of Object.values(raw.entities)) {
    if (e.kind !== 'character' || e.id === id) continue;
    const q = evaluateEntity(e, raw.timeline.tracks[e.id], t).transform.position;
    const d = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (d <= NEAR_M) out.push({ id: e.id, d });
  }
  return out.sort((a, b) => a.d - b.d || a.id.localeCompare(b.id)).map((x) => x.id);
}

function derive(raw: SceneDoc, entity: CharacterEntity): Performance[] {
  const tracks = raw.timeline.tracks[entity.id];
  const events = (tracks?.events ?? []).filter((e) => e.kind === 'fart');
  if (!events.length) return NONE;
  const converted = convertedEvents(tracks?.layers);
  const base = [...(tracks?.layers?.base ?? []), ...transitionBlocks(transitionsOf(raw, entity.id))];
  const registry = useAssets.getState().registry;
  const crossArms = ['clip.idle_cross_arms', 'clip.idle_cross_arms_chest', 'clip.idle_cross_arms_belly'][crossArmsVariant(entity.body)] ?? 'clip.idle_cross_arms';
  const suits = suitsFromBases((id) => clipOf(id)?.compatibleBases);
  // The runtime plays one-shots at the posture's rate on top of the block speed (PoseController, crossfade.ts).
  const polish = polishOf(entity);
  const oneshotRate = scaledPosture(polish.posture, polish.postureAmount).speed.oneshot;
  const out: Performance[] = [];
  for (const event of events) {
    if (converted.has(event.id)) continue;
    const shown = evaluateEntity(entity, tracks, event.t);
    if (shown.kind !== 'character') continue;
    const clipId = baseClipAt(base, shown.pose.clipId, event.t + 0.05);
    const family = poseFamily({ attachment: shown.attachment?.pose ?? null, posture: clipOf(clipId)?.posture ?? null, clipId });
    const plan = performancePlan(event, { family, near: nearOf(raw, entity.id, event.t), timelineDuration: raw.timeline.duration });
    if (!plan) continue;
    const layers = performanceBlocks(plan, {
      hasClip: (id) => !!registry?.get(id)?.clip,
      clipLength: (id) => {
        const d = clipOf(id)?.duration;
        return typeof d === 'number' && d > 0 ? d : null;
      },
      crossArms: registry?.get(crossArms)?.clip ? crossArms : 'clip.idle_cross_arms',
      seatRoom: family === 'sit' ? seatRoomOf(raw, shown.attachment) : null,
      suits, oneshotRate,
    });
    out.push({ event, plan, layers });
  }
  return out.length ? out : NONE;
}

/** The fart performances of character `id` (empty for imported humanoids and characters without fart markers). */
export function performancesOf(raw: SceneDoc, id: Id): Performance[] {
  const entity = raw.entities[id];
  // Only women fart (§22.4e): a man's marker from an older project keeps its cloud but gets no performance.
  if (entity?.kind !== 'character' || entity.source.type !== 'builtin' || !canFart(entity)) return NONE;
  if (!raw.timeline.tracks[id]?.events?.length) return NONE;
  const registry = useAssets.getState().registry;
  const hit = cache.get(id);
  if (hit && hit.tracks === raw.timeline.tracks && hit.entities === raw.entities && hit.duration === raw.timeline.duration && hit.registry === registry) {
    return hit.list;
  }
  const fresh = derive(raw, entity);
  // The same list while nothing it holds changed (the view re-measures the runtime's blocks on a new one).
  const key = JSON.stringify(fresh.map((p) => [p.event, p.layers]));
  const list = hit && hit.key === key ? hit.list : fresh;
  cache.set(id, { tracks: raw.timeline.tracks, entities: raw.entities, duration: raw.timeline.duration, registry, list, key });
  return list;
}

/** All derived performance blocks of a list, by layer. */
export function performanceLayers(list: readonly Performance[]): LayerBlocks | null {
  if (!list.length) return null;
  let out: LayerBlocks | null | undefined = {};
  for (const p of list) out = withPerformances(out, p.layers);
  return out ?? null;
}

/** QR6: the derived performance blocks of each character as the view merged them (the Fit layer reads them). */
export const performanceBlocksById = new Map<Id, LayerBlocks>();

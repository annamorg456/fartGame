// QR7 (SPEC §43.7): the exposure reactions of a document (animation/reactions/plan.ts) with the world filled in from
// the raw document: estimated places (placeAt: furniture frames from the anchors), stances (attachment pose, else the
// base clip's posture, QR3's transitions included), confinement (BL3's trapped gas and its release burst, a prank box's
// leak, a gas mask's capture) and who wears a mask (follow-up #45: from its put-on time, wornIn). Cached until the
// document's tracks, entities, order or duration, the clip library or the trapped-gas state change; each character's
// blocks stay the same object while unchanged, so its timeline is not re-set. Used by the character view (derived
// blocks), the timeline footer and the app actions.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { coverGas } from '../../app/coverState.ts';
import { poseFamily } from '../../animation/fartPerformance/plan.ts';
import { transitionBlocks } from '../../animation/polish/transitions.ts';
import { enclosureAt } from '../../animation/reactions/enclosure.ts';
import { type Confinement, type EventSmell, planSmellReactions, type SmellWorld, type StanceInfo } from '../../animation/reactions/plan.ts';
import type { SampledCloud } from '../../animation/reactions/exposure.ts';
import { placeAt, type Vec3 } from '../../animation/reactions/places.ts';
import { convertedSmell, type LayerBlocks, smellBlocks, withSmell } from '../../animation/reactions/smellBlocks.ts';
import { evaluateEntity } from '../../animation/timeline/evaluate.ts';
import type { ClipBlock, SceneEvent } from '../../animation/timeline/model.ts';
import { releaseBurst } from '../../blanket/release.ts';
import type { Entity, Id, SceneDoc } from '../../document/types.ts';
import { containerOf, fartBoxOf } from '../../interaction/attachment/containerGas.ts';
import { allCaptures, gasMasks } from '../../interaction/pranks/gasMask/capture.ts';
import { wornIn } from '../../interaction/pranks/gasMask/fill.ts';
import { predefinedFrame } from '../anchors/anchorWorld.ts';
import { transitionsOf } from '../polish/transitionsOf.ts';

export interface SmellState {
  events: EventSmell[];
  byCharacter: Map<Id, LayerBlocks>;
}

const EMPTY: SmellState = { events: [], byCharacter: new Map() };
const DEG = Math.PI / 180;

/** Sampled clouds by key (the last 32; a marker's cloud is re-sampled only when it or its farter changes). */
const clouds = new Map<string, SampledCloud>();
const cloudCache = {
  get: (key: string): SampledCloud | undefined => clouds.get(key),
  set: (key: string, cloud: SampledCloud): void => {
    clouds.set(key, cloud);
    while (clouds.size > 32) clouds.delete(clouds.keys().next().value as string);
  },
};

let cache: { tracks: unknown; entities: unknown; order: unknown; duration: number; registry: unknown; cover: unknown; state: SmellState } | null = null;
const keys = new Map<Id, string>();

const clipOf = (clipId: string) => useAssets.getState().registry?.get(clipId)?.clip;

function matrixOf(e: Entity): Matrix4 {
  const { position, rotationDeg, scale } = e.transform;
  const q = new Quaternion().setFromEuler(new Euler(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG));
  return new Matrix4().compose(new Vector3(...position), q, new Vector3(...scale));
}

function evaluatedMatrix(raw: SceneDoc, id: Id, t: number): Matrix4 | null {
  const e = raw.entities[id];
  return e ? matrixOf(evaluateEntity(e, raw.timeline.tracks[id], t)) : null;
}

/** The base clip at t: the strongest base block there (stored or a derived transition), else the shown pose clip. */
function baseClipAt(base: readonly ClipBlock[], fallback: string, t: number): string {
  let best: ClipBlock | null = null;
  for (const b of base) if (t >= b.start && t < b.start + b.length && b.weight > (best?.weight ?? 0)) best = b;
  return best?.clipId ?? fallback;
}

function makeWorld(raw: SceneDoc): SmellWorld {
  const registry = useAssets.getState().registry;
  const asset = (id: string) => registry?.get(id);
  const bases = new Map<Id, ClipBlock[]>();
  const baseOf = (id: Id): ClipBlock[] => {
    let list = bases.get(id);
    if (!list) {
      list = [...(raw.timeline.tracks[id]?.layers?.base ?? []), ...transitionBlocks(transitionsOf(raw, id))];
      bases.set(id, list);
    }
    return list;
  };
  const stance = (id: Id, t: number): StanceInfo => {
    const entity = raw.entities[id];
    if (entity?.kind !== 'character') return { family: 'stand', posture: null, on: null };
    const shown = evaluateEntity(entity, raw.timeline.tracks[id], t);
    if (shown.kind !== 'character') return { family: 'stand', posture: null, on: null };
    const clipId = baseClipAt(baseOf(id), shown.pose.clipId, t);
    const posture = clipOf(clipId)?.posture ?? null;
    const target = shown.attachment?.target;
    return {
      family: poseFamily({ attachment: shown.attachment?.pose ?? null, posture, clipId }),
      posture, on: !target || target.type === 'floor' ? null : target.type === 'character' ? 'character' : 'object',
      // Follow-up #44: shut in a hollow prop (a head box, inside a box or with the head out through its lid).
      enclosed: enclosureAt(raw, id, t, asset),
    };
  };
  const look = {
    frameOf: (a: Parameters<typeof predefinedFrame>[1]) => a.autoFrame ?? predefinedFrame(raw, a),
    postureOf: (id: Id, t: number) => stance(id, t).posture,
  };
  const captured = allCaptures(raw, () => null).byEvent;
  const masks = gasMasks(raw);
  const cover = coverGas(raw);
  const confinement = (farterId: Id, event: SceneEvent): Confinement => {
    if (captured.has(event.id)) return { kind: 'mask' };
    const trapped = cover.trapped.get(event.id);
    if (trapped) {
      const gas = cover.blankets.get(trapped.blanketId);
      const release = Number.isFinite(trapped.until) ? cover.releases.find((r) => r.blanketId === trapped.blanketId && Math.abs(r.t - trapped.until) < 1e-6) : undefined;
      if (!gas || !release) return { kind: 'trapped', release: null };
      // One burst per release: it counts for the latest fart it lets out.
      const before = cover.releases.filter((r) => r.blanketId === trapped.blanketId && r.t < release.t - 1e-6).map((r) => r.t);
      const since = before.length ? Math.max(...before) : -Infinity;
      const latest = gas.farts.filter((f) => f.t > since && f.t <= release.t + 1e-6).sort((a, b) => b.t - a.t || a.eventId.localeCompare(b.eventId))[0];
      if (latest?.eventId !== event.id) return { kind: 'trapped', release: null };
      const bed = evaluatedMatrix(raw, gas.bedId, release.t) ?? new Matrix4();
      const o = new Vector3(...release.origin).applyMatrix4(bed);
      const q = new Quaternion().setFromRotationMatrix(bed);
      return { kind: 'trapped', release: { event: releaseBurst(release), origin: [o.x, o.y, o.z], quaternion: [q.x, q.y, q.z, q.w] } };
    }
    const box = registry ? fartBoxOf(raw, farterId, event, asset) : null;
    if (box) {
      const m = evaluatedMatrix(raw, box.propId, event.t) ?? new Matrix4();
      const leak = box.volume.leaks[0] ?? [0, box.volume.floor + box.volume.ceiling, 0];
      const w = new Vector3(...leak).applyMatrix4(m);
      const occupants = new Set<Id>();
      for (const id of raw.order) if (raw.entities[id]?.kind === 'character' && containerOf(raw, id, event.t, asset)?.propId === box.propId) occupants.add(id);
      return { kind: 'box', leak: [w.x, w.y, w.z] as Vec3, occupants };
    }
    return { kind: 'open' };
  };
  // Characters (and what they rest on) without keys or base blocks stand still: one place for the whole timeline.
  const still = new Map<Id, boolean>();
  const isStill = (id: Id, depth = 0): boolean => {
    let v = still.get(id);
    if (v !== undefined) return v;
    const e = raw.entities[id];
    const tr = raw.timeline.tracks[id];
    v = !tr || (!tr.transformKeys?.length && !tr.attachKeys?.length && !tr.layers?.base?.length && !tr.stackEvents?.length);
    const target = e?.kind === 'character' ? e.attachment?.target : undefined;
    if (v && target && target.type !== 'floor') v = depth < 6 && (raw.entities[target.id]?.kind === 'character' ? isStill(target.id, depth + 1) : !raw.timeline.tracks[target.id]?.transformKeys?.length);
    still.set(id, v);
    return v;
  };
  const fixed = new Map<Id, ReturnType<typeof placeAt>>();
  const place = (id: Id, t: number): ReturnType<typeof placeAt> => {
    if (!isStill(id)) return placeAt(raw, id, t, look);
    if (!fixed.has(id)) fixed.set(id, placeAt(raw, id, 0, look));
    return fixed.get(id) ?? null;
  };
  return {
    place,
    stance,
    confinement,
    masked: (id, t) => masks.some((m) => m.wearerId === id && wornIn(m.mask, t)),
    converted: (id) => convertedSmell(raw.timeline.tracks[id]?.layers),
    canReact: (e) => e.source.type === 'builtin',
  };
}

function derive(raw: SceneDoc): SmellState {
  const any = Object.values(raw.timeline.tracks).some((tr) => tr.events?.some((e) => e.kind === 'fart' && e.reactions && e.reactions.enabled !== false));
  if (!any) return EMPTY;
  const registry = useAssets.getState().registry;
  const events = planSmellReactions(raw, makeWorld(raw), cloudCache);
  const byCharacter = new Map<Id, LayerBlocks>();
  const opts = {
    hasClip: (id: string) => !!registry?.get(id)?.clip,
    clipLength: (id: string) => {
      const d = clipOf(id)?.duration;
      return typeof d === 'number' && d > 0 ? d : null;
    },
    timelineDuration: raw.timeline.duration,
  };
  for (const ev of events) {
    for (const plan of ev.plans) {
      const layers = smellBlocks(plan, opts);
      byCharacter.set(plan.characterId, withSmell(byCharacter.get(plan.characterId), layers) ?? {});
    }
  }
  return { events, byCharacter };
}

/** The exposure reactions of a document (cached). */
export function smellState(raw: SceneDoc): SmellState {
  const registry = useAssets.getState().registry;
  const cover = coverGas(raw);
  const c = cache;
  if (c && c.tracks === raw.timeline.tracks && c.entities === raw.entities && c.order === raw.order && c.duration === raw.timeline.duration
    && c.registry === registry && c.cover === cover) return c.state;
  const prev = c?.state ?? EMPTY;
  const fresh = derive(raw);
  // The same per-character object while its blocks are unchanged.
  for (const [id, layers] of fresh.byCharacter) {
    const key = JSON.stringify(layers);
    const old = prev.byCharacter.get(id);
    if (old && keys.get(id) === key) fresh.byCharacter.set(id, old);
    keys.set(id, key);
  }
  cache = { tracks: raw.timeline.tracks, entities: raw.entities, order: raw.order, duration: raw.timeline.duration, registry, cover, state: fresh };
  return fresh;
}

/** The derived smell reaction blocks of character `id` (null when none). */
export function smellLayersOf(raw: SceneDoc, id: Id): LayerBlocks | null {
  return smellState(raw).byCharacter.get(id) ?? null;
}

/** The reactions planned for one marker (empty when its reactions are off or nobody smells it). */
export function smellOfEvent(raw: SceneDoc, eventId: Id): EventSmell | null {
  return smellState(raw).events.find((e) => e.event.id === eventId) ?? null;
}

/**
 * QR11: the smell world of a document (estimated places and stances) and one marker's exposures, also when its
 * reactions are off (then measured as if they were on: who the cloud reaches and when; no reaction picks are used).
 */
export function directionInputs(raw: SceneDoc, eventId: Id): { world: SmellWorld; smell: EventSmell | null } {
  const own = smellOfEvent(raw, eventId);
  if (own) return { world: makeWorld(raw), smell: own };
  const tracks = { ...raw.timeline.tracks };
  let found = false;
  for (const [id, tr] of Object.entries(tracks)) {
    const i = tr.events?.findIndex((e) => e.id === eventId) ?? -1;
    if (i < 0 || !tr.events) continue;
    const events = [...tr.events];
    const e = events[i]!;
    events[i] = { ...e, reactions: { ...e.reactions, enabled: true, seed: e.reactions?.seed ?? 1 } };
    tracks[id] = { ...tr, events };
    found = true;
  }
  if (!found) return { world: makeWorld(raw), smell: null };
  const doc: SceneDoc = { ...raw, timeline: { ...raw.timeline, tracks } };
  const world = makeWorld(doc);
  const smell = planSmellReactions(doc, world, cloudCache).find((e) => e.event.id === eventId) ?? null;
  return { world, smell };
}

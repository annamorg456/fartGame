// Prank props in the app (SPEC §23, P4): adding them from the Pranks tab, firing them (a manual trigger event on the
// prop's Events row at the playhead, with its linked sound), snapping the whoopee cushion into a free under slot (or
// freeing it), handing a spray can or air freshener to a character, putting the clothespin on a nose, converting a
// derived cushion event into a manual one, and the cached derived state (`prankState`) the viewport, the Events row
// and the audio share.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { AudioClip } from '../animation/timeline/model.ts';
import type { AssetEntry } from '../assets/manifest.ts';
import type { AssetRegistry } from '../assets/registry.ts';
import { addEntities } from '../document/commands/entities.ts';
import { holdPrank, placeCushion, type PrankPatch, setPrank } from '../document/commands/prank.ts';
import { addEvents, type EventRef } from '../document/commands/timeline/events.ts';
import { createId, createProp } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { CushionSeat, Id, PrankKind, PrankSocket, SceneDoc, Transform, Vec3 } from '../document/types.ts';
import { cushionWorld, CUSHION_SNAP_RADIUS, type CushionTimeline, hasUnderSlot } from '../interaction/pranks/cushion.ts';
import {
  type ClipLookup, cushionTimelines, type DerivedEvent, derivedAudioClips, docSoundLookup, prankEvent, prankSound,
} from '../interaction/pranks/derivedEvents.ts';
import { defaultPrank, isHeldKind, isTriggerKind, prankDef } from '../interaction/pranks/model.ts';
import { freeSpot } from '../interaction/placement.ts';
import { horizontalDistance, type WorldAnchor } from '../interaction/snap.ts';
import { worldAnchors } from '../viewport/anchors/anchorWorld.ts';
import { rootOf } from '../viewport/objects.ts';
import { useAssets } from './assets.ts';
import { editor } from './editorStore.ts';
import type { SoundChoice } from '../audio/groups.ts';
import { bundleForChoices } from './soundLibraryActions.ts';
import { randomSeed } from './eventActions.ts';
import { playback } from './playback.ts';
import { voiceClips } from '../audio/voiceClips.ts';
import { gasMaskAudio } from './gasMaskState.ts';
import { foleyState } from './foleyState.ts';
import { voiceState } from './voiceState.ts';

const doc = (): SceneDoc => docs.store.getState().doc;
const DEG = 180 / Math.PI;

/** Clip markers from the manifest (§30.3) for the derivation. */
export function clipLookup(registry: AssetRegistry | null): ClipLookup {
  return (clipId) => {
    const clip = registry?.get(clipId)?.clip;
    if (!clip) return undefined;
    return { duration: clip.duration, seated: clip.markers.find((m) => m.name === 'seated')?.time, loop: clip.kind === 'loop' || clip.kind === 'pose' };
  };
}

export interface PrankState {
  derived: DerivedEvent[];
  timelines: Map<Id, CushionTimeline>;
  /** The derived events' transient sounds (never stored in the document). */
  audio: AudioClip[];
}

let cache: { doc: SceneDoc; registry: AssetRegistry | null; state: PrankState } | null = null;

/** Derived cushion events and timelines of a document (cached per document version and registry). */
export function prankState(d: SceneDoc = doc()): PrankState {
  const registry = useAssets.getState().registry;
  if (cache && cache.doc === d && cache.registry === registry) return cache.state;
  const { derived, timelines } = cushionTimelines(d, clipLookup(registry));
  const state = { derived, timelines, audio: derivedAudioClips(d, derived) };
  cache = { doc: d, registry, state };
  return state;
}

/**
 * Every clip the live mix and the export play: the Audio row, the characters' voice lines (V1), the derived cushion
 * sounds and (QR10) the automatic foley. P7: farts captured by a gas mask hose sound muffled through it, with a whoosh
 * while the gas travels.
 */
export function mixClips(d: SceneDoc = doc()): AudioClip[] {
  const foley = foleyState(d).clips;
  const cushions = prankState(d).audio;
  const extra = foley.length ? [...cushions, ...foley] : cushions;
  // Follow-up #38: the automatic voices (reactions, giggles) and the room ambience.
  const auto = voiceState(d).clips;
  const voice = auto.length ? [...voiceClips(d), ...auto] : voiceClips(d);
  const clips = extra.length || voice.length ? [...d.timeline.audio, ...voice, ...extra] : d.timeline.audio;
  const masked = gasMaskAudio(d, clips);
  return masked === clips ? clips : [...masked];
}

function toTransform(position: Vector3, quaternion: Quaternion, scale: Vec3): Transform {
  const e = new Euler().setFromQuaternion(quaternion, 'XYZ');
  const r = (v: number): number => Math.round(v * 1e4) / 1e4;
  return { position: [r(position.x), r(position.y), r(position.z)], rotationDeg: [r(e.x * DEG), r(e.y * DEG), r(e.z * DEG)], scale: [...scale] };
}

/** Sit anchors with an under slot in the scene, in world, with the cushion that holds each (if any). */
export function underSlots(d: SceneDoc = doc()): Array<WorldAnchor & { cushionId: Id | null }> {
  const held = new Map<string, Id>();
  for (const e of Object.values(d.entities)) {
    if (e.kind === 'prop' && e.prank?.kind === 'cushion' && e.prank.seat) held.set(`${e.prank.seat.targetId}#${e.prank.seat.anchor}`, e.id);
  }
  return worldAnchors(d)
    .filter((a) => a.parent.type === 'furniture' && a.parent.id !== null && hasUnderSlot(a.anchor))
    .map((a) => ({ ...a, cushionId: held.get(`${a.owner}#${a.anchor.id}`) ?? null }));
}

/** The world transform of a cushion seated on `seat` (from the furniture's live root), or null. */
export function cushionSeatTransform(d: SceneDoc, seat: CushionSeat, hidden: boolean, scale: Vec3): Transform | null {
  const furniture = d.entities[seat.targetId];
  const root = rootOf(seat.targetId);
  if (furniture?.kind !== 'prop' || !root) return null;
  const def = useAssets.getState().registry?.get(furniture.assetId)?.anchors?.find((a) => a.id === seat.anchor);
  if (!def) return null;
  root.updateWorldMatrix(true, false);
  const { position, quaternion } = cushionWorld(root.matrixWorld, def, hidden);
  return toTransform(position, quaternion, scale);
}

/** Snaps a cushion into a seat's under slot (one step; a cushion already there is freed). */
export function snapCushion(id: Id, seat: CushionSeat): void {
  const e = doc().entities[id];
  if (e?.kind !== 'prop') return;
  const transform = cushionSeatTransform(doc(), seat, e.prank?.hidden ?? false, e.transform.scale) ?? undefined;
  docs.dispatch(placeCushion, { id, seat, ...(transform ? { transform } : {}) });
}

/** The nearest free under slot to a point within `radius` (horizontal), or null. */
export function nearestUnderSlot(from: Vec3, self: Id, radius = Infinity): CushionSeat | null {
  let best: CushionSeat | null = null;
  let bestD = radius;
  for (const slot of underSlots()) {
    if (slot.cushionId && slot.cushionId !== self) continue;
    const d = horizontalDistance(slot.world, from);
    if (d <= bestD && slot.parent.type === 'furniture' && slot.parent.id) {
      bestD = d;
      best = { targetId: slot.parent.id, anchor: slot.anchor.id };
    }
  }
  return best;
}

/**
 * After a gizmo drop (inside its transaction): a cushion over a free under slot snaps onto it; a seated cushion dragged
 * away from its slot lies free where it was dropped.
 */
export function dropCushion(id: Id): void {
  const e = doc().entities[id];
  if (e?.kind !== 'prop' || e.prank?.kind !== 'cushion') return;
  const seat = nearestUnderSlot(e.transform.position, id, CUSHION_SNAP_RADIUS);
  if (seat) snapCushion(id, seat);
  else if (e.prank.seat) docs.dispatch(placeCushion, { id, seat: null });
}

export function freeCushion(id: Id): void {
  docs.dispatch(placeCushion, { id, seat: null });
}

export function editPrank(ids: readonly Id[], patch: PrankPatch, label: string, coalesce?: string): void {
  docs.dispatch(setPrank, { ids: [...ids], patch, label, ...(coalesce ? { coalesce } : {}) });
}

/** SND1 (§24.2): a prank prop's trigger sound: one sound, a group (copied into the project) or none. */
export function choosePrankSound(ids: readonly Id[], choice: SoundChoice | null): void {
  const patch: PrankPatch = !choice ? { sound: null, soundGroup: undefined }
    : choice.kind === 'group' ? { soundGroup: choice.id } : { sound: choice.id, soundGroup: undefined };
  const bundle = bundleForChoices([choice ?? undefined]);
  docs.dispatch(setPrank, { ids: [...ids], patch, label: 'Prank sound', ...(bundle ? { bundle } : {}) });
}

/** Hands a held prop to a character (spray can, air freshener) or puts the clothespin on its nose. */
export function holdBy(id: Id, characterId: Id, socket?: PrankSocket): void {
  const e = doc().entities[id];
  if (e?.kind !== 'prop' || !e.prank) return;
  const s = socket ?? prankDef(e.prank.kind).holdSocket ?? 'hand_r';
  docs.dispatch(holdPrank, { id, holder: { characterId, socket: s } });
}

/** Drops a held prop where it is now (its current world transform). */
export function dropHeld(id: Id): void {
  const root = rootOf(id);
  const e = doc().entities[id];
  if (!root || e?.kind !== 'prop') {
    docs.dispatch(holdPrank, { id, holder: null });
    return;
  }
  root.updateWorldMatrix(true, false);
  const p = new Vector3();
  const q = new Quaternion();
  new Matrix4().copy(root.matrixWorld).decompose(p, q, new Vector3());
  docs.dispatch(holdPrank, { id, holder: null, transform: toTransform(new Vector3(p.x, 0, p.z), q, e.transform.scale) });
}

/** SND1: the sound of the prop's latest trigger before `t` (a group never repeats it). */
function previousPick(id: Id, t: number): string | undefined {
  const d = doc();
  const before = (d.timeline.tracks[id]?.events ?? []).filter((e) => e.t < t && e.linkedAudioId);
  const last = before[before.length - 1];
  return last ? d.timeline.audio.find((c) => c.id === last.linkedAudioId)?.soundId : undefined;
}

/** Fires a prank prop at `t` (default: the playhead): a manual trigger on its Events row plus its linked sound. */
export function firePrank(ids: readonly Id[], t = playback.get().time): EventRef[] {
  const entries: Array<{ id: Id; event: ReturnType<typeof prankEvent>; audio?: AudioClip }> = [];
  for (const id of ids) {
    const e = doc().entities[id];
    if (e?.kind !== 'prop' || !e.prank || !isTriggerKind(e.prank.kind)) continue;
    const seed = randomSeed();
    const event = prankEvent(createId(), t, e.prank, seed);
    const audio = prankSound(createId(), t, e.prank, seed, docSoundLookup(doc()), previousPick(id, t));
    entries.push({ id, event, ...(audio ? { audio } : {}) });
  }
  if (!entries.length) return [];
  docs.dispatch(addEvents, { entries, label: entries.length > 1 ? 'Fire pranks' : 'Fire prank' });
  const refs = entries.map((x) => ({ id: x.id, eventId: x.event.id }));
  playback.set({ selectedEvents: refs, selectedKeys: [], selectedBlocks: [] });
  return refs;
}

/** "Convert to manual": a manual trigger at the derived event's time (it then takes over that sitting session). */
export function convertDerived(event: DerivedEvent): void {
  const e = doc().entities[event.cushionId];
  if (e?.kind !== 'prop' || !e.prank) return;
  const manual = prankEvent(createId(), event.t, e.prank, event.seed);
  const audio = prankSound(createId(), event.t, e.prank, event.seed, docSoundLookup(doc()), previousPick(event.cushionId, event.t));
  docs.dispatch(addEvents, { entries: [{ id: event.cushionId, event: manual, ...(audio ? { audio } : {}) }], label: 'Convert to manual trigger' });
  playback.set({ selectedEvents: [{ id: event.cushionId, eventId: manual.id }], selectedKeys: [], selectedBlocks: [] });
}

/**
 * Adds a prank prop from the Pranks tab (one step). The cushion goes into the nearest free under slot (to the scene
 * center) when there is one; a held prop goes to the selected character's hand (the clothespin on its nose).
 */
export function addPrank(kind: PrankKind, asset: AssetEntry | undefined): Id {
  const def = prankDef(kind);
  const id = createId();
  const d = doc();
  const position = freeSpot(Object.values(d.entities).filter((e) => e.kind !== 'light').map((e) => e.transform.position));
  const prop = createProp(id, asset?.id ?? def.assetId, asset?.name ?? def.label, position);
  prop.prank = defaultPrank(kind, randomSeed());
  const selectedCharacter = editor.get().selection.find((s) => d.entities[s]?.kind === 'character') ?? null;
  if (isHeldKind(kind) && selectedCharacter) {
    prop.prank.holder = { characterId: selectedCharacter, socket: def.holdSocket ?? 'hand_r' };
    prop.parentId = selectedCharacter;
  }
  if (kind === 'cushion') {
    const seat = nearestUnderSlot([0, 0, 0], id);
    const transform = seat ? cushionSeatTransform(d, seat, false, prop.transform.scale) : null;
    if (seat && transform) {
      prop.prank.seat = seat;
      prop.parentId = seat.targetId;
      prop.transform = transform;
    }
  }
  docs.dispatch(addEntities, { entities: [prop], label: `Add ${def.label.toLowerCase()}` });
  editor.select([id]);
  return id;
}

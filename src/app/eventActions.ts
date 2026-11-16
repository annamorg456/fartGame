// Events and reactions (SPEC §22.4, §23.4, §23.5, P2): fart markers on characters' Events rows (placed by T / Fart with
// Auto key on, or the row's "+" button), reactions added at the playhead ("Add reaction…"), and "Add reactions to
// nearby characters" after an event (seeded, one undo step, Reroll swaps the result for a new seed in one step).
import { Vector3 } from 'three';
import type { AssetEntry, Posture } from '../assets/manifest.ts';
import { type NearbyCandidate, planBlocks, planNearbyReactions, NEARBY_RADIUS } from '../animation/reactions/nearby.ts';
import { enclosureAt } from '../animation/reactions/enclosure.ts';
import { reaction, reactionBlocks, reactionFit, type ReactionId, reactionLayers } from '../animation/reactions/pool.ts';
import { evaluateDoc, evaluateEntity } from '../animation/timeline/evaluate.ts';
import { withFallBlocks } from '../stacking/collapse.ts';
import { stackDistances } from '../stacking/events.ts';
import type { SceneEvent } from '../animation/timeline/model.ts';
import { addEvents, addReactionBlocks, type EventPatch, type EventRef, type ReactionBlockEntry, updateEvents } from '../document/commands/timeline/events.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { createFartEvent } from '../particles/events.ts';
import { farters, FART_RULE_NOTE } from '../interaction/pranks/fartRule.ts';
import type { PaletteId } from '../particles/params.ts';
import type { FartShape, ParamOverrides } from '../particles/shape.ts';
import { rootOf } from '../viewport/objects.ts';
import { useAssets } from './assets.ts';
import { linkedSoundFor } from './audioActions.ts';
import { eventClip, fartChoiceFor, previousSoundOn, resolveEventSound, resoundEvents } from './eventSounds.ts';
import type { SoundChoice } from '../audio/groups.ts';
import { type EventSoundEntry, setCharacterFartSound, setEventSounds } from '../document/commands/sounds.ts';
import { appLookup, bundleForChoices } from './soundLibraryActions.ts';
import { editor } from './editorStore.ts';
import { playback } from './playback.ts';
import { enableSmellReactions } from './smellActions.ts';

const doc = (): SceneDoc => docs.store.getState().doc;
const assetOf = (id: string): AssetEntry | undefined => useAssets.getState().registry?.get(id);
export const randomSeed = (): number => Math.floor(Math.random() * 1_000_000);

/** Places fart markers on characters' Events rows at `t` (one undo step) and selects them. Only women fart (follow-up #31). */
export function placeFartEvents(ids: readonly Id[], t: number, o: {
  presetId: string; palette: PaletteId; seeds?: readonly number[]; sizeScale?: number; linger?: boolean; shape?: FartShape; overrides?: ParamOverrides;
}): EventRef[] {
  const allowed = farters(doc(), ids);
  if (!allowed.length) {
    if (ids.length) editor.toast(FART_RULE_NOTE);
    return [];
  }
  const entries = allowed.map((id, i) => {
    const event = createFartEvent(createId(), t, {
      presetId: o.presetId, palette: o.palette, sizeScale: o.sizeScale, seed: o.seeds?.[i] ?? randomSeed(), linger: o.linger,
      shape: o.shape, overrides: o.overrides,
    });
    // SND1: the character's sound or group (else the Fart controls' default) goes on the marker.
    const choice = fartChoiceFor(id);
    if (choice) event.sound = choice;
    // P3: the linked sound on the Audio row (on by default).
    return { id, event, audio: linkedSoundFor(event, id) };
  });
  if (!entries.length) return [];
  const bundle = bundleForChoices(entries.map((e) => e.event.sound));
  docs.dispatch(addEvents, { entries, bundle, label: entries.length > 1 ? 'Add fart markers' : 'Add fart marker' });
  const refs = entries.map((e) => ({ id: e.id, eventId: e.event.id }));
  playback.set({ selectedEvents: refs, selectedKeys: [], selectedBlocks: [] });
  return refs;
}

export function editEvents(refs: readonly EventRef[], patch: EventPatch, label: string, coalesce?: string): void {
  // SND1: a new seed picks again from the markers' groups (in the same undo step).
  const sounds = patch.seed !== undefined
    ? resoundEvents(doc(), refs, appLookup(), { seed: patch.seed }).map((r) => ({ eventId: r.eventId, source: r.resolved.source, soundId: r.resolved.soundId }))
    : undefined;
  docs.dispatch(updateEvents, { refs: [...refs], patch, label, coalesce, sounds });
}

/**
 * SND1 (§24.2): a marker's Sound (one sound, a group, or null = its particle preset's sound). Its linked clip gets the
 * resolved sound (created when missing) and the project keeps a copy of the sound or group: one undo step.
 */
export function chooseEventSound(refs: readonly EventRef[], choice: SoundChoice | null): void {
  const d = doc();
  const lib = appLookup();
  const entries: EventSoundEntry[] = [];
  for (const ref of refs) {
    const event = findEvent(d, ref);
    if (!event) continue;
    const resolved = resolveEventSound(event, choice ?? undefined, lib, previousSoundOn(d, ref.id, event.t, event.id));
    entries.push({ ref, choice, audio: { ...resolved, clip: eventClip(createId(), event.id, event.t, resolved) } });
  }
  if (!entries.length) return;
  docs.dispatch(setEventSounds, { entries, bundle: bundleForChoices([choice ?? undefined]), label: 'Change event sound' });
}

/** SND1: a character's "Fart sounds" override (null = the Fart controls' default); the project keeps a copy. */
export function setCharacterFartSounds(ids: readonly Id[], choice: SoundChoice | null): void {
  const bundle = bundleForChoices([choice ?? undefined]);
  docs.dispatch(setCharacterFartSound, { ids: [...ids], choice, ...(bundle ? { bundle } : {}) });
}

export function findEvent(d: SceneDoc, ref: EventRef): SceneEvent | undefined {
  return d.timeline.tracks[ref.id]?.events?.find((e) => e.id === ref.eventId);
}

const clipInfo = (clipId: string) => useAssets.getState().registry?.get(clipId)?.clip;

/**
 * The base posture of a character at scene time t: its Base block there (S4 falls included: a fallen body lies), else
 * its (keyed) default clip.
 */
export function postureAt(d: SceneDoc, id: Id, t: number): Posture | null {
  const entity = d.entities[id];
  if (entity?.kind !== 'character') return null;
  const tracks = d.timeline.tracks[id];
  const base = withFallBlocks(tracks?.layers, tracks?.stackEvents)?.base ?? [];
  const block = [...base].reverse().find((b) => t >= b.start && t < b.start + b.length);
  if (block) return clipInfo(block.clipId)?.posture ?? null;
  const shown = evaluateEntity(entity, tracks, t);
  return shown.kind === 'character' ? clipInfo(shown.pose.clipId)?.posture ?? null : null;
}

const v = new Vector3();

/** World position of a character's root now (the viewport), else its document position at t. */
function positionOf(d: SceneDoc, id: Id, t: number): [number, number, number] {
  const root = rootOf(id);
  if (root) {
    root.updateWorldMatrix(true, false);
    root.getWorldPosition(v);
    return [v.x, v.y, v.z];
  }
  const entity = d.entities[id];
  if (!entity) return [0, 0, 0];
  const p = evaluateEntity(entity, d.timeline.tracks[id], t).transform.position;
  return [p[0], p[1], p[2]];
}

/** QR7 (§43.7): lying, or resting on another character, at t (reactions keep its base pose). */
export function postureSafe(d: SceneDoc, id: Id, t: number): boolean {
  const entity = d.entities[id];
  if (entity?.kind !== 'character') return false;
  const shown = evaluateEntity(entity, d.timeline.tracks[id], t);
  if (shown.kind === 'character' && shown.attachment?.target.type === 'character') return true;
  if (shown.kind === 'character' && shown.attachment?.pose.startsWith('lay')) return true;
  const posture = postureAt(d, id, t);
  return posture === 'lie_back' || posture === 'lie_front' || posture === 'lie_side' || posture === 'stacked';
}

/** The last nearby batch, so Reroll can swap it for a new seed (editor state, not saved). */
let lastNearby: { source: EventRef; seed: number; radius: number; blocks: Array<{ id: Id; blockId: Id }> } | null = null;

/** True when the last nearby batch for this event is still in the document (Reroll is offered). */
export function canReroll(ref: EventRef): boolean {
  const event = findEvent(doc(), ref);
  if (event?.reactions) return true;
  if (!lastNearby || lastNearby.source.id !== ref.id || lastNearby.source.eventId !== ref.eventId) return false;
  const tracks = doc().timeline.tracks;
  return lastNearby.blocks.some((b) => Object.values(tracks[b.id]?.layers ?? {}).some((list) => list?.some((x) => x.id === b.blockId)));
}

/**
 * "Add reactions to nearby characters" (SPEC §23.5) for an event: every other character within `radius` reacts
 * 0.3–1.2 s after it. `reroll`: replace the previous result for this event with a new seed. Returns how many react.
 */
export function addNearbyReactions(ref: EventRef, o: { reroll?: boolean; radius?: number; seed?: number } = {}): number {
  const d = doc();
  const event = findEvent(d, ref);
  if (!event) return 0;
  // QR7 (§43.7): a fart marker's reactions follow its cloud (exposure, derived); other events keep the radius.
  if (event.kind === 'fart' && d.entities[ref.id]?.kind === 'character') return enableSmellReactions(ref, o);
  const radius = o.radius ?? (o.reroll && lastNearby ? lastNearby.radius : NEARBY_RADIUS);
  const seed = o.seed ?? randomSeed();
  // S3 (§29.7): in a stack, the characters directly above and below the farter react first; L2: then the rest of
  // the stack, level by level, then everyone else.
  const levels = stackDistances(evaluateDoc(d, event.t), ref.id);
  const candidates: NearbyCandidate[] = Object.values(d.entities)
    .filter((e) => e.kind === 'character' && e.id !== ref.id && e.visible)
    .map((e) => ({
      id: e.id, position: positionOf(d, e.id, event.t), posture: postureAt(d, e.id, event.t + 0.75), stackNeighbour: levels.get(e.id) === 1, stackRank: levels.get(e.id),
      // Follow-up #44: a body shut in a box (or its head in a head box) gets only reactions that suit it.
      enclosed: enclosureAt(d, e.id, event.t + 0.75, assetOf),
    }));
  const plans = planNearbyReactions(candidates, { sourceId: ref.id, source: positionOf(d, ref.id, event.t), t: event.t, seed, radius });
  const replace = o.reroll && canReroll(ref) && lastNearby ? lastNearby.blocks : undefined;
  if (plans.length === 0) {
    editor.toast(`No other character within ${radius} m`);
    return 0;
  }
  const batches = planBlocks(plans, {
    clipDuration: (clipId) => clipInfo(clipId)?.duration ?? null, timelineDuration: d.timeline.duration, newId: createId,
  });
  const entries: ReactionBlockEntry[] = batches.flatMap((b) => b.entries.map((e) => ({ id: b.characterId, layer: e.layer, block: e.block })));
  docs.dispatch(addReactionBlocks, { entries, replace, label: replace ? 'Reroll reactions' : 'Add reactions to nearby characters' });
  lastNearby = { source: ref, seed, radius, blocks: entries.map((e) => ({ id: e.id, blockId: e.block.id })) };
  editor.toast(`${plans.length} ${plans.length === 1 ? 'character reacts' : 'characters react'}: ${plans.map((p) => p.reaction.label.toLowerCase()).join(', ')}`);
  return plans.length;
}

/** "Add reaction…" (SPEC §30.4): a reaction on characters at the playhead (one undo step), with its expression. */
export function addReactionAt(ids: readonly Id[], reactionId: ReactionId, t = playback.get().time): void {
  const def = reaction(reactionId);
  const d = doc();
  if (!def) return;
  // QR7 (§43.7): posture-safe: a character lying or resting on another character keeps its base pose (only the
  // upper body, head and face react). Follow-up #44: a lying or boxed body plays only the rows that suit it (the
  // head-only cough, else just the expression).
  let kept = 0;
  let confined = 0;
  let face = 0;
  const entries: ReactionBlockEntry[] = ids.filter((id) => d.entities[id]?.kind === 'character').flatMap((id) => {
    const safe = postureSafe(d, id, t);
    const body = { posture: postureAt(d, id, t), enclosed: enclosureAt(d, id, t, assetOf) };
    const fit = reactionFit(def, body);
    if (fit === 'confined') confined++;
    else if (fit === 'face') face++;
    const layers = (reactionLayers(def, body) ?? def.layers).filter((l) => !(safe && l === 'base'));
    if (safe && fit !== 'confined' && fit !== 'face' && def.layers.includes('base')) kept++;
    const list = reactionBlocks(def, t, { clipDuration: clipInfo(def.clipId)?.duration ?? null, timelineDuration: d.timeline.duration, newId: createId, layers }).entries;
    return list.map((e) => ({ id, layer: e.layer, block: e.block }));
  });
  if (confined) editor.toast(`${def.label}: only the head reacts (lying or in a box)`);
  else if (face) editor.toast(`${def.label}: only the face reacts (lying or in a box)`);
  else if (kept) editor.toast(`${kept === 1 ? 'It keeps its' : 'They keep their'} pose (lying or on someone): only the face reacts`);
  if (!entries.length) return;
  docs.dispatch(addReactionBlocks, { entries, label: `Add reaction: ${def.label}` });
  const posture = ids.length === 1 && ids[0] ? postureAt(d, ids[0], t) : null;
  if (posture && !def.bases.includes(posture) && !confined && !face) editor.toast(`${def.label} is made for other poses; it still plays`);
}

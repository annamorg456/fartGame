// QR7 (SPEC §43.7): exposure reactions from the app. "Add reactions to nearby characters" on a fart marker switches its
// reactions on with a seed (one undo step): who reacts, how and when is derived from where its cloud goes, so moving
// the marker or a character re-times them. Reroll picks a new seed; Strength, the comic extras and Off edit the
// marker; "Convert to editable" stores the derived blocks (the derived ones of that marker then stay away). The
// characters' smell profiles (on, personality, sensitivity) have their own command.
import type { EventRef } from '../document/commands/timeline/events.ts';
import { addReactionBlocks, type ReactionBlockEntry, updateEvents } from '../document/commands/timeline/events.ts';
import { setSmellProfile } from '../document/commands/smell.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { SMELL_ACTION_LABELS } from '../animation/reactions/ladder.ts';
import { type SmellProfile, type SmellReactionSettings, smellReactionsOf } from '../animation/reactions/settings.ts';
import { editableSmell, isDerivedSmell, type LayerBlocks } from '../animation/reactions/smellBlocks.ts';
import type { TimelineLayer } from '../animation/timeline/model.ts';
import { smellOfEvent, smellState } from '../viewport/smellReactions/smellReactionsOf.ts';
import { editEvents, findEvent, randomSeed } from './eventActions.ts';
import { editor } from './editorStore.ts';

const doc = (): SceneDoc => docs.store.getState().doc;

/** Edits the reaction settings of markers (one undo step; drags coalesce). */
export function setSmellReactions(refs: readonly EventRef[], patch: Partial<SmellReactionSettings> | null, label: string, coalesce?: string): void {
  editEvents(refs, { reactions: patch }, label, coalesce);
}

/** Who reacts to a marker and how ("Ava: sniff check, Rosa: coughs"), or null when nobody does. */
export function smellSummary(d: SceneDoc, eventId: Id): string | null {
  const smell = smellOfEvent(d, eventId);
  if (!smell?.plans.length) return null;
  return [...smell.plans].sort((a, b) => a.start - b.start)
    .map((p) => `${d.entities[p.characterId]?.name ?? p.characterId}: ${SMELL_ACTION_LABELS[p.pick.action].toLowerCase()} at ${p.start.toFixed(1)} s`)
    .join(', ');
}

/**
 * "Add reactions to nearby characters" (§23.5, QR7): the marker's reactions on (a new seed; `reroll` always picks a new
 * one). Returns how many characters react.
 */
export function enableSmellReactions(ref: EventRef, o: { reroll?: boolean; seed?: number } = {}): number {
  const event = findEvent(doc(), ref);
  if (!event) return 0;
  const current = smellReactionsOf(event);
  const seed = o.seed ?? (o.reroll || !current ? randomSeed() : current.seed);
  setSmellReactions([ref], { enabled: true, seed }, o.reroll ? 'Reroll reactions' : 'Add reactions to nearby characters');
  const smell = smellOfEvent(doc(), ref.eventId);
  const n = smell?.plans.length ?? 0;
  const summary = smellSummary(doc(), ref.eventId);
  editor.toast(n ? `${n} ${n === 1 ? 'character reacts' : 'characters react'} as the smell reaches them: ${summary}` : 'Nobody is close enough to smell it (they react when the cloud reaches them)');
  return n;
}

/** A new seed for each marker's reactions (one step). */
export function rerollSmellReactions(refs: readonly EventRef[]): void {
  const d = doc();
  const own = refs.filter((ref) => smellReactionsOf(findEvent(d, ref) ?? {}));
  if (!own.length) return;
  const perEvent = Object.fromEntries(own.map((ref) => [ref.eventId, { reactions: { seed: randomSeed() } }]));
  docs.dispatch(updateEvents, { refs: [...own], patch: {}, perEvent, label: 'Reroll reactions' });
}

/** The derived reaction blocks of one marker, per character. */
function derivedOf(d: SceneDoc, eventId: Id): Array<{ id: Id; layers: LayerBlocks }> {
  const out: Array<{ id: Id; layers: LayerBlocks }> = [];
  for (const [id, layers] of smellState(d).byCharacter) {
    const mine: Partial<Record<TimelineLayer, NonNullable<LayerBlocks[TimelineLayer]>>> = {};
    let any = false;
    for (const [layer, list] of Object.entries(layers) as Array<[TimelineLayer, NonNullable<LayerBlocks[TimelineLayer]>]>) {
      const own = list.filter((b) => b.smell?.eventId === eventId && isDerivedSmell(b));
      if (own.length) {
        mine[layer] = own;
        any = true;
      }
    }
    if (any) out.push({ id, layers: mine });
  }
  return out;
}

/** "Convert to editable": stores the markers' derived reaction blocks (one undo step). */
export function convertSmellReactions(refs: readonly EventRef[]): number {
  const d = doc();
  const entries: ReactionBlockEntry[] = [];
  for (const ref of refs) {
    for (const { id, layers } of derivedOf(d, ref.eventId)) {
      for (const e of editableSmell(layers, createId)) entries.push({ id, layer: e.layer, block: e.block });
    }
  }
  if (!entries.length) {
    editor.toast('No derived reactions to convert');
    return 0;
  }
  docs.dispatch(addReactionBlocks, { entries, label: 'Convert reactions to editable' });
  return entries.length;
}

/** True when a marker's reactions were converted for at least one character. */
export function smellConverted(d: SceneDoc, eventId: Id): boolean {
  return Object.values(d.timeline.tracks).some((tr) => Object.values(tr.layers ?? {}).some((list) => list?.some((b) => b.smell?.eventId === eventId && !isDerivedSmell(b))));
}

/** Characters' smell profiles (Behaviour → Smell). */
export function setSmellProfiles(ids: readonly Id[], smell: Partial<SmellProfile>, label: string, coalesce?: string): void {
  docs.dispatch(setSmellProfile, { ids: [...ids], smell, label, coalesce });
}

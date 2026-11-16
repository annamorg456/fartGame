// Chaos helper (SPEC §30.5, L2): fills the selected characters' upper, head, additive and Face rows over a time range
// with seeded random actions (src/animation/chaos.ts). One undo step: earlier chaos blocks of those characters that
// overlap the range are replaced, the user's own blocks stay (chaos fills around them). Reroll = the same characters
// and range with a new seed; Clear removes the chaos blocks in the range. The panel's settings live in `useChaos`
// (editor state, not saved).
import { create } from 'zustand';
import { type ChaosCharacter, type ChaosClipInfo, type ChaosEnclosure, type ChaosLayer, chaosSummary, MIN_CHAOS_BLOCK, planChaos } from '../animation/chaos.ts';
import { enclosureAt } from '../animation/reactions/enclosure.ts';
import { type ClipBlock, playRange, TIMELINE_LAYERS, type TimelineDoc, type TimelineLayer } from '../animation/timeline/model.ts';
import { addReactionBlocks } from '../document/commands/timeline/events.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { useAssets } from './assets.ts';
import { editor } from './editorStore.ts';
import { postureAt, randomSeed } from './eventActions.ts';

export interface ChaosSettings {
  /** Range in scene seconds (null = the play range: in/out, else the whole timeline). */
  range: [number, number] | null;
  layers: Record<ChaosLayer, boolean>;
  /** The seed of the last Chaos (Reroll picks a new one). */
  seed: number | null;
}

export const useChaos = create<ChaosSettings>()(() => ({
  range: null,
  layers: { upper: true, head: true, additive: true, face: true },
  seed: null,
}));

const doc = (): SceneDoc => docs.store.getState().doc;

/** The range Chaos uses: the panel's own, else the play range; clamped to the timeline. */
export function chaosRange(timeline: TimelineDoc = doc().timeline, range = useChaos.getState().range): [number, number] {
  const [a, b] = range ?? playRange(timeline);
  const end = Math.min(Math.max(a, b), timeline.duration);
  return [Math.max(0, Math.min(a, end)), end];
}

const clipInfo = (clipId: string): ChaosClipInfo | null => {
  const clip = useAssets.getState().registry?.get(clipId)?.clip;
  return clip ? { duration: clip.duration, compatibleBases: clip.compatibleBases } : null;
};

const CHAOS_ROWS: readonly TimelineLayer[] = ['upper', 'head', 'additive', 'face'];
const overlapsRange = (b: ClipBlock, [s, e]: [number, number]): boolean => b.start < e && s < b.start + b.length;

/** The chaos blocks of these characters overlapping the range (what a new Chaos or Clear replaces). */
export function chaosBlocksIn(d: SceneDoc, ids: readonly Id[], range: [number, number]): Array<{ id: Id; blockId: Id }> {
  const out: Array<{ id: Id; blockId: Id }> = [];
  for (const id of ids) {
    const layers = d.timeline.tracks[id]?.layers;
    for (const layer of TIMELINE_LAYERS) {
      for (const b of layers?.[layer] ?? []) if (b.chaos && overlapsRange(b, range)) out.push({ id, blockId: b.id });
    }
  }
  return out;
}

const characterIds = (d: SceneDoc, ids: readonly Id[]): Id[] => ids.filter((id) => d.entities[id]?.kind === 'character');

/** The selected characters (Chaos works on them). */
export const selectedCharacters = (): Id[] => characterIds(doc(), editor.get().selection);

/**
 * Chaos for characters over the range (one undo step). `seed` absent = a new random seed (Reroll). Returns the
 * number of blocks placed.
 */
export function applyChaos(ids: readonly Id[] = selectedCharacters(), o: { seed?: number; reroll?: boolean } = {}): number {
  const d = doc();
  const people = characterIds(d, ids);
  if (people.length === 0) {
    editor.toast('Select one or more characters first');
    return 0;
  }
  const range = chaosRange(d.timeline);
  if (range[1] - range[0] < MIN_CHAOS_BLOCK) {
    editor.toast(`The range is too short (at least ${MIN_CHAOS_BLOCK} s)`);
    return 0;
  }
  const settings = useChaos.getState();
  const seed = o.seed ?? randomSeed();
  const characters: ChaosCharacter[] = people.map((id) => {
    const layers = d.timeline.tracks[id]?.layers;
    const busy: ChaosCharacter['busy'] = {};
    for (const layer of CHAOS_ROWS) busy[layer] = (layers?.[layer] ?? []).filter((b) => !b.chaos);
    // Follow-up #44: no arm or face actions inside a box, no head-row or face actions with the head in a head box.
    const enclosure = (t: number): ChaosEnclosure => enclosureAt(d, id, t, (asset) => useAssets.getState().registry?.get(asset)) ?? null;
    return { id, postureAt: (t: number) => postureAt(d, id, t), enclosureAt: enclosure, busy };
  });
  const entries = planChaos(characters, { start: range[0], end: range[1], seed, layers: settings.layers, clipInfo, newId: createId });
  const replace = chaosBlocksIn(d, people, range);
  if (entries.length === 0 && replace.length === 0) {
    editor.toast('No free time on those rows in the range');
    return 0;
  }
  docs.dispatch(addReactionBlocks, {
    entries: entries.map((e) => ({ id: e.characterId, layer: e.layer, block: e.block })),
    replace, label: o.reroll ? 'Reroll chaos' : 'Chaos',
  });
  useChaos.setState({ seed });
  editor.toast(`Chaos: ${chaosSummary(entries)} (seed ${seed})`, 'success');
  return entries.length;
}

/** Reroll: the same characters and range, a new seed (one undo step). */
export const rerollChaos = (ids: readonly Id[] = selectedCharacters()): number => applyChaos(ids, { reroll: true });

/** Removes the chaos blocks of these characters in the range (one undo step). */
export function clearChaos(ids: readonly Id[] = selectedCharacters()): number {
  const d = doc();
  const replace = chaosBlocksIn(d, characterIds(d, ids), chaosRange(d.timeline));
  if (replace.length === 0) {
    editor.toast('No chaos blocks in the range');
    return 0;
  }
  docs.dispatch(addReactionBlocks, { entries: [], replace, label: 'Clear chaos' });
  return replace.length;
}

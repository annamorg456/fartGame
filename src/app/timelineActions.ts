// Timeline actions (SPEC §11.3, §26, B14): Auto key wiring, "Add key" (K), deleting the timeline selection, adding
// clip blocks at the playhead, and the scene at the playhead (evaluated document) for panels and the viewport.
import { clipEntries } from '../animation/clips/catalog.ts';
import { faceClipId, faceExpression } from '../animation/reactions/pool.ts';
import { isPerformanceClip, PERF_CLIP_PREFIX } from '../animation/fartPerformance/blocks.ts';
import { FART_STYLE_LABELS } from '../animation/fartPerformance/styles.ts';
import { isSmellClip, SMELL_CLIP_LABELS, SMELL_CLIP_PREFIX } from '../animation/reactions/smellBlocks.ts';
import { EXPRESSIONS } from '../character/head/params.ts';
import { UNIT_GROUPS, unitClipId, unitLabel, unitOfClip } from '../character/head/units.ts';
import { HAIR_MOVES, hairMoveClipId, hairMoveDef, type HairMoveId, hairMoveOf } from '../character/hair/moves.ts';
import { evaluateDoc } from '../animation/timeline/evaluate.ts';
import { type TimelineLayer } from '../animation/timeline/model.ts';
import { paramsOf } from '../animation/timeline/params.ts';
import { paramRow, rowParam } from '../animation/timeline/rows.ts';
import { attachValue, applyAutoKey } from '../document/commands/timeline/autoKey.ts';
import { deleteAudioClips } from '../document/commands/timeline/audio.ts';
import { addBlock, deleteBlocks, newBlock } from '../document/commands/timeline/blocks.ts';
import { deleteEvents } from '../document/commands/timeline/events.ts';
import { deleteKeys, type KeyEntry, setKeys } from '../document/commands/timeline/keys.ts';
import { docs } from '../document/store.ts';
import type { Entity, Id, SceneDoc } from '../document/types.ts';
import { importedClipId } from '../import/entries.ts';
import { useAssets } from './assets.ts';
import { deleteCutOrRemap } from './cameraTrackActions.ts';
import { editor } from './editorStore.ts';
import { playback } from './playback.ts';

/** Installs the auto key hook: every command's keyable changes are keyed (Auto key on) or marked unkeyed. */
export function installAutoKey(): void {
  docs.setAfterApply((draft, before, info) => {
    const { time, autoKey } = playback.get();
    const changes = applyAutoKey(draft, before, { t: time, autoKey }, info);
    if (changes.length) queueMicrotask(() => playback.markUnkeyed(changes));
  });
  // Another project (open, new, template): back to the start, nothing selected or unkeyed. A shorter duration pulls
  // the playhead in.
  docs.store.subscribe((state, prev) => {
    if (state.doc.meta.createdAt !== prev.doc.meta.createdAt) {
      playback.set({ time: 0, outTime: 0, playing: false, unkeyed: {}, selectedKeys: [], selectedBlocks: [], expanded: [], selectedCut: null, selectedRemap: null });
    } else if (playback.get().time > state.doc.timeline.duration) {
      playback.seek(state.doc.timeline.duration);
    } else if (state.doc.timeline.timeRemap !== prev.doc.timeline.timeRemap) {
      // C3: a remap edit keeps the scene frame on screen; the playhead moves on the output ruler.
      playback.resync();
    }
  });
}

let cache: { doc: SceneDoc | null; time: number; unkeyed: object | null; value: SceneDoc | null } = { doc: null, time: NaN, unkeyed: null, value: null };

/** The document at the playhead (keyed values sampled, unkeyed changes shown), cached per (doc, time, marks). */
export function sceneAtPlayhead(): SceneDoc {
  const doc = docs.store.getState().doc;
  const { time, unkeyed } = playback.get();
  if (cache.doc === doc && cache.time === time && cache.unkeyed === unkeyed && cache.value) return cache.value;
  const value = evaluateDoc(doc, time, unkeyed);
  cache = { doc, time, unkeyed, value };
  return value;
}

/** Value of a key row on an entity as shown now. */
function rowValue(entity: Entity, row: string): unknown {
  if (row === 'transform') return entity.transform;
  if (row === 'attach') return attachValue(entity);
  const param = rowParam(row);
  return param ? paramsOf(entity).find((p) => p.id === param)?.get(entity) ?? null : null;
}

/** Rows K keys by default when nothing is unkeyed: transform, or the placement of an attached character. */
function defaultRows(entity: Entity): string[] {
  if (entity.kind === 'character' && entity.attachment) {
    return paramsOf(entity).filter((p) => p.requires === 'attachment').map((p) => paramRow(p.id));
  }
  return ['transform'];
}

/**
 * "Add key" (K, SPEC §11.3): keys every unkeyed change at the playhead; with none, keys the selected entities'
 * transform (placement when attached) at their current value. One undo step.
 */
export function addKeysAtPlayhead(): void {
  const { time, unkeyed } = playback.get();
  const doc = docs.store.getState().doc;
  const shown = sceneAtPlayhead();
  const entries: KeyEntry[] = [];
  const marked = Object.entries(unkeyed);
  if (marked.length) {
    for (const [id, rows] of marked) {
      const entity = doc.entities[id];
      if (!entity) continue;
      for (const row of rows) {
        const value = rowValue(entity, row);
        if (value !== null && value !== undefined) entries.push({ id, row, t: time, value });
      }
    }
  } else {
    for (const id of editor.get().selection) {
      const entity = shown.entities[id];
      if (!entity) continue;
      for (const row of defaultRows(entity)) {
        const value = rowValue(entity, row);
        if (value !== null && value !== undefined) entries.push({ id, row, t: time, value });
      }
    }
  }
  if (!entries.length) {
    editor.toast('Select an object to key it');
    return;
  }
  docs.dispatch(setKeys, { entries });
  playback.clearUnkeyed();
}

/** Deletes the selected keys and blocks. Returns false when nothing was selected. */
export function deleteTimelineSelection(): boolean {
  const { selectedKeys, selectedBlocks, selectedEvents, selectedAudio } = playback.get();
  if (deleteCutOrRemap()) return true;
  if (!selectedKeys.length && !selectedBlocks.length && !selectedEvents.length && !selectedAudio.length) return false;
  if (selectedAudio.length) docs.dispatch(deleteAudioClips, { ids: selectedAudio });
  if (selectedKeys.length) docs.dispatch(deleteKeys, { keys: selectedKeys });
  if (selectedBlocks.length) docs.dispatch(deleteBlocks, { refs: selectedBlocks });
  if (selectedEvents.length) docs.dispatch(deleteEvents, { refs: selectedEvents });
  playback.clearSelection();
  return true;
}

/**
 * Clips offered on a layer row: the clips made for it first (layer hint), then every other clip (any clip can play on
 * any layer; the masks keep upper/head/additive off the legs). Face has no clips yet (V1, P2).
 */
export function clipsForLayer(layer: TimelineLayer, characterId?: Id): Array<{ id: string; name: string; hinted: boolean; group?: string }> {
  // P2: the Face row holds expressions. QR5: and, advanced, single facial units.
  if (layer === 'face') {
    return [
      ...EXPRESSIONS.map((e) => ({ id: faceClipId(e.id), name: e.label, hinted: true })),
      ...UNIT_GROUPS.flatMap((g) => g.units.map((u) => ({ id: unitClipId(u), name: unitLabel(u), hinted: false, group: `Units: ${g.label.toLowerCase()} (advanced)` }))),
    ];
  }
  // HAIR1: the Hair row holds templated hair moves.
  if (layer === 'hair') return HAIR_MOVES.map((m) => ({ id: hairMoveClipId(m.id), name: m.label, hinted: true }));
  const registry = useAssets.getState().registry;
  if (!registry) return [];
  const all = clipEntries(registry.ofType('clip')).map((c) => ({ id: c.id, name: c.name, hinted: c.info.layerHint === layer }));
  // B17: an imported character's own animations come first ("From this model").
  const own = embeddedClipsOf(characterId).map((c) => ({ ...c, hinted: true }));
  return [...own, ...all.filter((c) => c.hinted), ...all.filter((c) => !c.hinted)];
}

/** B17: the clip ids and names of an imported character's own animations (none for built-in characters). */
function embeddedClipsOf(characterId: Id | undefined): Array<{ id: string; name: string }> {
  const doc = docs.store.getState().doc;
  const entity = characterId ? doc.entities[characterId] : undefined;
  if (entity?.kind !== 'character' || entity.source.type !== 'imported') return [];
  const importId = entity.source.importId;
  const model = doc.imports?.[importId]?.model;
  if (!model?.humanoid) return [];
  return (model.animations ?? []).map((a, i) => ({ id: importedClipId(importId, i), name: `${a.name} (this model)` }));
}

export function clipName(clipId: string): string {
  const unit = unitOfClip(clipId);
  if (unit) return unitLabel(unit);
  const expression = faceExpression(clipId);
  if (expression) return EXPRESSIONS.find((e) => e.id === expression)?.label ?? expression;
  const move = hairMoveOf(clipId);
  if (move) return hairMoveDef(move).label;
  // QR6: a converted fart performance's body block.
  if (isPerformanceClip(clipId)) {
    const style = clipId.slice(PERF_CLIP_PREFIX.length);
    return `Fart: ${(FART_STYLE_LABELS as Readonly<Record<string, string>>)[style] ?? style}`;
  }
  // QR7: a smell reaction's body or marker.
  if (isSmellClip(clipId)) return `Smell: ${SMELL_CLIP_LABELS[clipId.slice(SMELL_CLIP_PREFIX.length)] ?? clipId.slice(SMELL_CLIP_PREFIX.length)}`;
  return useAssets.getState().registry?.get(clipId)?.name ?? clipId.replace(/^clip\./, '');
}

/** Adds a block of `clipId` on a character's layer at the playhead (its clip length; poses and loops 3 s). */
export function addBlockAtPlayhead(id: Id, layer: TimelineLayer, clipId: string): void {
  const move = hairMoveOf(clipId);
  if (move) {
    addHairMoveAtPlayhead(id, move);
    return;
  }
  const info = faceExpression(clipId) || unitOfClip(clipId) ? undefined : useAssets.getState().registry?.get(clipId)?.clip;
  const { time } = playback.get();
  const { duration } = docs.store.getState().doc.timeline;
  const loop = !info || info.kind !== 'oneshot';
  const wanted = info && info.kind === 'oneshot' ? info.duration : 3;
  const start = Math.min(time, Math.max(0, duration - 0.5));
  const length = Math.max(0.5, Math.min(wanted, duration - start));
  const block = newBlock(clipId, start, length, loop);
  docs.dispatch(addBlock, { id, layer, block });
  playback.set({ selectedBlocks: [{ id, blockId: block.id }], selectedKeys: [] });
}

/**
 * HAIR1 (SPEC §42): a templated hair move on the character's Hair row at the playhead (one-shots: their length;
 * loops and held states: 3 s), from the Hair row, the Hair tab or the Pose tab.
 */
export function addHairMoveAtPlayhead(id: Id, move: HairMoveId): void {
  const def = hairMoveDef(move);
  const { time } = playback.get();
  const { duration } = docs.store.getState().doc.timeline;
  const start = Math.min(time, Math.max(0, duration - 0.5));
  const wanted = def.kind === 'oneshot' ? def.duration : 3;
  const block = newBlock(hairMoveClipId(move), start, Math.max(0.5, Math.min(wanted, duration - start)), def.kind === 'loop');
  if (def.kind === 'oneshot') {
    block.blendIn = 0.1;
    block.blendOut = 0.2;
  }
  docs.dispatch(addBlock, { id, layer: 'hair', block });
  playback.set({ selectedBlocks: [{ id, blockId: block.id }], selectedKeys: [] });
}

/** The key button of a row: keys the row's value as shown at the playhead (one undo step). */
export function keyRowAtPlayhead(id: Id, row: string): void {
  const { time, unkeyed } = playback.get();
  const marked = unkeyed[id]?.includes(row) ?? false;
  const entity = (marked ? docs.store.getState().doc : sceneAtPlayhead()).entities[id];
  if (!entity) return;
  const value = rowValue(entity, row);
  if (value === null || value === undefined) return;
  docs.dispatch(setKeys, { entries: [{ id, row, t: time, value }] });
  if (marked) playback.clearUnkeyed(id);
}

/** Entities listed on the timeline: characters, cameras, anything keyed, and the selection (SPEC §26.1). */
export function timelineEntities(order: readonly Id[], entities: SceneDoc['entities'], tracks: SceneDoc['timeline']['tracks'], selection: readonly Id[]): Id[] {
  return order.filter((id) => {
    const e = entities[id];
    if (!e) return false;
    // P4: prank props (except the clothespin) always show their Events row.
    const prank = e.kind === 'prop' && e.prank !== undefined && e.prank.kind !== 'clothespin';
    return e.kind === 'character' || e.kind === 'camera' || prank || id in tracks || selection.includes(id);
  });
}

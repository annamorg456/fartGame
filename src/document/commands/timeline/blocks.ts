// Clip block commands for character layer rows (SPEC §26.1, §30, B14): add, change (start, length, blend in/out,
// weight, speed, offset, loop), move and delete. Values are clamped; times snap to the output frame rate.
import { type ClipBlock, snapToFrame, TIMELINE_LAYERS, type TimelineLayer } from '../../../animation/timeline/model.ts';
import { createId } from '../../factory.ts';
import type { Command } from '../../store.ts';
import type { Id, SceneDoc } from '../../types.ts';
import { pruneTracks, tracksOf } from './keys.ts';
import type { Draft } from 'immer';

export interface BlockRef {
  id: Id;
  blockId: Id;
}

export type BlockPatch = Partial<Pick<ClipBlock, 'clipId' | 'start' | 'length' | 'speed' | 'offset' | 'weight' | 'blendIn' | 'blendOut' | 'loop' | 'blendMode'>>;

const MIN_LENGTH = 0.1;

const clamp = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  v === undefined || !Number.isFinite(v) ? fallback : Math.min(hi, Math.max(lo, v));

/** A clean block from a patch over a base (pure). */
export function cleanBlock(base: ClipBlock, patch: BlockPatch, fps: number): ClipBlock {
  const start = snapToFrame(clamp(patch.start, 0, 3600, base.start), fps);
  const length = Math.max(MIN_LENGTH, snapToFrame(clamp(patch.length, MIN_LENGTH, 3600, base.length), fps));
  const out: ClipBlock = {
    ...base,
    clipId: typeof patch.clipId === 'string' && /^(clip|face)\./.test(patch.clipId) ? patch.clipId : base.clipId,
    start, length,
    speed: clamp(patch.speed, 0.25, 2, base.speed),
    offset: clamp(patch.offset, -3600, 3600, base.offset),
    weight: clamp(patch.weight, 0, 1, base.weight),
    blendIn: clamp(patch.blendIn, 0, length, base.blendIn),
    blendOut: clamp(patch.blendOut, 0, length, base.blendOut),
    loop: typeof patch.loop === 'boolean' ? patch.loop : base.loop,
  };
  // QR3: 'auto' (the character's setting) is stored as no field.
  const mode = patch.blendMode ?? base.blendMode;
  if (mode === 'inertial' || mode === 'linear') out.blendMode = mode;
  else delete out.blendMode;
  return out;
}

/** A new block: full weight, normal speed, from the clip start, 0.25 s blends. */
export function newBlock(clipId: string, start: number, length: number, loop: boolean, id: Id = createId()): ClipBlock {
  return { id, clipId, start, length, speed: 1, offset: 0, weight: 1, blendIn: 0.25, blendOut: 0.25, loop };
}

function findBlock(doc: Draft<SceneDoc>, ref: BlockRef): { list: ClipBlock[]; index: number; layer: TimelineLayer } | null {
  const layers = doc.timeline.tracks[ref.id]?.layers;
  if (!layers) return null;
  for (const layer of TIMELINE_LAYERS) {
    const list = layers[layer];
    const index = list?.findIndex((b) => b.id === ref.blockId) ?? -1;
    if (list && index >= 0) return { list, index, layer };
  }
  return null;
}

export const addBlock: Command<{ id: Id; layer: TimelineLayer; block: ClipBlock }> = {
  type: 'timeline/add-block',
  label: () => 'Add clip block',
  apply: (doc, { id, layer, block }) => {
    if (doc.entities[id]?.kind !== 'character' || !TIMELINE_LAYERS.includes(layer)) return;
    const tracks = tracksOf(doc, id);
    tracks.layers ??= {};
    const list = (tracks.layers[layer] ??= []);
    if (list.some((b) => b.id === block.id)) return;
    list.push(cleanBlock(block, {}, doc.timeline.fps));
    list.sort((a, b) => a.start - b.start);
  },
};

export const updateBlocks: Command<{ refs: BlockRef[]; patch: BlockPatch; coalesce?: string; label?: string }> = {
  type: 'timeline/update-blocks',
  label: ({ label }) => label ?? 'Change clip block',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { refs, patch }) => {
    for (const ref of refs) {
      const found = findBlock(doc, ref);
      const block = found?.list[found.index];
      if (!found || !block) continue;
      found.list[found.index] = cleanBlock(block, patch, doc.timeline.fps);
      found.list.sort((a, b) => a.start - b.start);
    }
  },
};

/** Moves blocks by `delta` seconds, or trims one edge (`edge`: the start keeps the clip in place, like a trim). */
export const shiftBlocks: Command<{ refs: BlockRef[]; delta: number; edge?: 'start' | 'end' }> = {
  type: 'timeline/shift-blocks',
  label: ({ edge }) => (edge ? 'Trim clip block' : 'Move clip block'),
  apply: (doc, { refs, delta, edge }) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    for (const ref of refs) {
      const found = findBlock(doc, ref);
      const b = found?.list[found.index];
      if (!found || !b) continue;
      const patch: BlockPatch = edge === 'end' ? { length: b.length + delta }
        : edge === 'start' ? { start: b.start + delta, length: b.length - delta, offset: b.offset + delta * b.speed }
          : { start: b.start + delta };
      if (edge === 'start' && b.length - delta < MIN_LENGTH) continue;
      found.list[found.index] = cleanBlock(b, patch, doc.timeline.fps);
      found.list.sort((x, y) => x.start - y.start);
    }
  },
};

export const deleteBlocks: Command<{ refs: BlockRef[] }> = {
  type: 'timeline/delete-blocks',
  label: ({ refs }) => (refs.length > 1 ? 'Delete clip blocks' : 'Delete clip block'),
  apply: (doc, { refs }) => {
    for (const ref of refs) {
      const found = findBlock(doc, ref);
      if (found) found.list.splice(found.index, 1);
      pruneTracks(doc, ref.id);
    }
  },
};

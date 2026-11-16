// Layer action commands (SPEC §30, L1): add, change or remove the upper, head or additive action of characters.
// Slider drags (weight, speed) run in a history transaction or coalesce by key (one undo step per drag).
import { ACTION_LAYERS } from '../../animation/layers/types.ts';
import type { Command } from '../store.ts';
import type { ActionLayer, Id, LayerAction, PoseParams } from '../types.ts';

export interface LayerActionPatch {
  clipId?: string;
  weight?: number;
  speed?: number;
  offset?: number;
  loop?: boolean;
}

/** A new action: full weight, normal speed, from the start, looping. */
export const DEFAULT_LAYER_ACTION: Readonly<Omit<LayerAction, 'clipId'>> = { weight: 1, speed: 1, offset: 0, loop: true };

const clamp = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  v === undefined || !Number.isFinite(v) ? fallback : Math.min(hi, Math.max(lo, v));

/**
 * Applies a patch to one layer (null removes its action). A layer without an action needs a valid clip id to start
 * one; invalid values are ignored. Pure, so it is unit-tested directly.
 */
export function patchLayer(pose: PoseParams, layer: ActionLayer, patch: LayerActionPatch | null): void {
  if (!ACTION_LAYERS.includes(layer)) return;
  if (patch === null) {
    pose.layers[layer] = null;
    return;
  }
  const validClip = typeof patch.clipId === 'string' && patch.clipId.startsWith('clip.');
  const current = pose.layers[layer];
  if (!current && !validClip) return;
  const base: LayerAction = current ?? { clipId: patch.clipId!, ...DEFAULT_LAYER_ACTION };
  pose.layers[layer] = {
    clipId: validClip ? patch.clipId! : base.clipId,
    weight: clamp(patch.weight, 0, 1, base.weight),
    speed: clamp(patch.speed, 0.25, 2, base.speed),
    offset: clamp(patch.offset, -3600, 3600, base.offset),
    loop: typeof patch.loop === 'boolean' ? patch.loop : base.loop,
  };
}

export const setLayerAction: Command<{ ids: Id[]; layer: ActionLayer; action: LayerActionPatch | null; coalesce?: string; label?: string }> = {
  type: 'character/layer-action',
  label: ({ label }) => label ?? 'Change action',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, layer, action }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (entity?.kind === 'character') patchLayer(entity.pose, layer, action);
    }
  },
};

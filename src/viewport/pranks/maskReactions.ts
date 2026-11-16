// P7 (SPEC §23.8): the derived reaction blocks of a gas mask wearer (interaction/pranks/gasMask/reactions.ts), for
// CharacterView: recomputed when the document or a measured capture decision changes; the same object while nothing
// changed, so the character's timeline is not re-set every render.
import { useMemo, useRef } from 'react';
import { useDoc } from '../../app/editorStore.ts';
import { gasMaskState, useGasMaskVersion } from '../../app/gasMaskState.ts';
import type { ClipBlock, TimelineLayer } from '../../animation/timeline/model.ts';
import type { Id } from '../../document/types.ts';
import { maskReactionBlocks } from '../../interaction/pranks/gasMask/reactions.ts';

type Layers = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

export function useMaskReactions(characterId: Id): Layers | null {
  const version = useGasMaskVersion((s) => s.version);
  // Only documents with a gas mask worn by this character are followed.
  const doc = useDoc((s) => (s.doc.order.some((id) => {
    const e = s.doc.entities[id];
    return e?.kind === 'prop' && e.prank?.kind === 'gasmask' && e.prank.holder?.characterId === characterId;
  }) ? s.doc : null));
  const last = useRef<{ key: string; value: Layers | null }>({ key: 'null', value: null });
  return useMemo(() => {
    void version;
    const keep = (value: Layers | null): Layers | null => {
      const key = JSON.stringify(value);
      if (key !== last.current.key) last.current = { key, value };
      return last.current.value;
    };
    if (!doc) return keep(null);
    const state = gasMaskState(doc);
    let out: Layers | null = null;
    for (const mask of state.masks) {
      if (mask.wearerId !== characterId) continue;
      const layers = maskReactionBlocks(mask.maskId, state.byMask.get(mask.maskId) ?? [], mask.mask.offAt, doc.timeline.duration);
      for (const [layer, blocks] of Object.entries(layers) as Array<[TimelineLayer, readonly ClipBlock[]]>) {
        out ??= {};
        out[layer] = [...(out[layer] ?? []), ...blocks];
      }
    }
    return keep(out);
  }, [doc, version, characterId]);
}

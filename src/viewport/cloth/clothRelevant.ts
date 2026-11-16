// Which document changes can affect a cloth bake (SPEC §44.1 "stale after an edit"; split from clothSampler.ts for
// follow-up #45). Structural sharing keeps unchanged parts' references, so the test is by reference. §49.2: a blanket
// whose only change is its cutaway (the `cutaway` / `cutawaySide` fields or its `blanket.cutaway` keys) is not a cloth
// change: the cutaway only hides parts of the drawn cloth. No React.
import { cutawayKeysOnly, cutawayOnly } from '../../blanket/cutaway.ts';
import type { SceneDoc } from '../../document/types.ts';
import { wearsFootwear } from './clothInputs.ts';

/** Character fields that move its body proxies (looks, outfit, hair, skin and sounds do not). */
const BODY_FIELDS = ['visible', 'transform', 'source', 'body', 'pose', 'attachment', 'fit', 'stackSway', 'stackStruggle', 'blanketGrab'] as const;
const CLOTH_KINDS: ReadonlySet<string> = new Set(['character', 'blanket', 'prop']);

/**
 * Whether a document change can affect a cloth bake: the timeline length, entities added or removed, a blanket (§49.2:
 * other than its cutaway) or prop (beds, attach targets), a character's body-moving fields, or the timeline track of
 * any of those. Cameras, lights, emitters, the room and looks do not re-record.
 */
export function clothRelevant(next: SceneDoc, prev: SceneDoc): boolean {
  if (next.timeline.duration !== prev.timeline.duration || next.order !== prev.order) return true;
  for (const id of next.order) {
    const a = next.entities[id];
    const b = prev.entities[id];
    if (a === b) continue;
    if (!a || !b || a.kind !== b.kind) return true;
    if (a.kind === 'character' && b.kind === 'character') {
      if (BODY_FIELDS.some((k) => a[k] !== b[k])) return true;
      // BLQ3: shoes pad the feet for the cloth (padding.ts); other outfit edits never re-record.
      if (a.outfit !== b.outfit && wearsFootwear(a) !== wearsFootwear(b)) return true;
    } else if (a.kind === 'blanket' && b.kind === 'blanket') {
      if (!cutawayOnly(a, b)) return true;
    } else if (CLOTH_KINDS.has(a.kind)) {
      return true;
    }
  }
  if (next.timeline.tracks !== prev.timeline.tracks) {
    for (const id of new Set([...Object.keys(next.timeline.tracks), ...Object.keys(prev.timeline.tracks)])) {
      const ta = next.timeline.tracks[id];
      const tb = prev.timeline.tracks[id];
      if (ta === tb) continue;
      const entity = next.entities[id] ?? prev.entities[id];
      if (entity?.kind === 'blanket' && cutawayKeysOnly(ta, tb)) continue;
      if (entity && CLOTH_KINDS.has(entity.kind)) return true;
    }
  }
  return false;
}

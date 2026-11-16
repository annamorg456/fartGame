// Timeline playback in the viewport (SPEC §11.3, §26, B14). First thing every frame: advances the playhead while
// playing, then places every keyed object at its sampled transform (unkeyed changes show the document value).
// Attached characters are placed by AttachmentSync from their evaluated attachment. An object whose keys were all
// removed goes back to its document transform once. Follow-up #45 (SPEC §49.3): a prop with `prop.visible` keys shows
// or hides with them (its root; the gas mask, the leash and held prank props read the same evaluated value), and goes
// back to its document visibility once its keys are gone.
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { PROP_VISIBLE_PARAM } from '../../animation/timeline/rows/propRows.ts';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { applyTransform, rootOf } from '../objects.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

let synced = new Set<Id>();
let shown = new Set<Id>();

export function TimelineSync() {
  useTimedFrame('timeline', (_, dt) => {
    playback.advance(Math.min(dt, 0.1));
    const doc = docs.store.getState().doc;
    const ids = Object.keys(doc.timeline.tracks);
    const next = new Set<Id>();
    const nextShown = new Set<Id>();
    if (ids.length) {
      const scene = sceneAtPlayhead();
      for (const id of ids) {
        const entity = scene.entities[id];
        const tracks = doc.timeline.tracks[id];
        if (!entity || !tracks) continue;
        if (entity.kind === 'prop' && tracks.params?.[PROP_VISIBLE_PARAM]?.length) {
          const root = rootOf(id);
          if (root) {
            root.visible = entity.visible;
            nextShown.add(id);
          }
        }
        // S3: stack events take characters off their stack (standing at the event's spot).
        if (!tracks.transformKeys?.length && !tracks.attachKeys?.length && !tracks.stackEvents?.length) continue;
        if (entity.kind === 'character' && entity.attachment) continue;
        const root = rootOf(id);
        if (!root) continue;
        applyTransform(root, entity.transform);
        next.add(id);
      }
    }
    for (const id of synced) {
      if (next.has(id)) continue;
      const entity = doc.entities[id];
      const root = rootOf(id);
      if (entity && root && !(entity.kind === 'character' && entity.attachment)) applyTransform(root, entity.transform);
    }
    for (const id of shown) {
      if (nextShown.has(id)) continue;
      const root = rootOf(id);
      const entity = doc.entities[id];
      if (root && entity) root.visible = entity.visible;
    }
    synced = next;
    shown = nextShown;
  }, -2);
  return null;
}

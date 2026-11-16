// What a command touched, read from its Immer patch paths (PERF8, SPEC §45.8). The auto-key hook uses it to compare
// only the entities a command changed instead of every entity × every timeline param on every dispatch.
import type { Patch } from 'immer';
import type { Id, SceneDoc } from './types.ts';

export interface ApplyInfo {
  /** The command's result (plain and frozen): read values here, write through the draft. */
  after: SceneDoc;
  /** Entities whose value changed, in patch order; null when the whole entity map (or document) was replaced. */
  touched: ReadonlySet<Id> | null;
  /** Entities were added or removed (or the map was replaced). */
  entitySet: boolean;
  /** The command changed the timeline (tracks, keys, blocks, events, audio, settings). */
  timeline: boolean;
}

export function applyInfo(patches: readonly Patch[], after: SceneDoc): ApplyInfo {
  let touched: Set<Id> | null = new Set();
  let entitySet = false;
  let timeline = false;
  for (const patch of patches) {
    const path = patch.path;
    const root = path[0];
    if (root === undefined) {
      touched = null;
      entitySet = true;
      timeline = true;
      continue;
    }
    if (root === 'timeline') {
      timeline = true;
    } else if (root === 'entities') {
      if (path.length === 1) {
        touched = null;
        entitySet = true;
      } else {
        if (path.length === 2 && patch.op !== 'replace') entitySet = true;
        touched?.add(String(path[1]));
      }
    }
  }
  return { after, touched, entitySet, timeline };
}

// Stack row commands (SPEC §29.7, S3): add (one or a "build up over time" plan), move, change and delete join / leave
// events on characters' Stack rows. Times snap to the output frame rate and stay inside the duration; hop lengths
// stay in 0.4–0.6 s. Every edit is one undo step. S4: a collapse (one `fall` per member) replaces the stack's earlier
// falls in one step, can be removed as a whole, and a moved fall keeps its tip start the same time before it.
import { snapToFrame, type StackEvent } from '../../../animation/timeline/model.ts';
import { clampHop, clampHopHeight, sortStackEvents } from '../../../stacking/events.ts';
import type { Command } from '../../store.ts';
import type { Id, SceneDoc } from '../../types.ts';
import { plain, pruneTracks, tracksOf } from './keys.ts';

export interface StackEventRef {
  id: Id;
  eventId: Id;
}

export type StackEventPatch = Partial<Pick<StackEvent, 'kind' | 'duration' | 'height' | 'clipId' | 'spot'>>;

function clean(event: StackEvent, fps: number, duration: number): StackEvent {
  return {
    ...event,
    t: snapToFrame(Math.min(Math.max(0, event.t), duration), fps),
    duration: clampHop(event.duration),
    height: clampHopHeight(event.height),
  };
}

const isCharacter = (doc: Pick<SceneDoc, 'entities'>, id: Id): boolean => doc.entities[id]?.kind === 'character';

export const addStackEvents: Command<{ entries: Array<{ id: Id; event: StackEvent }>; replace?: boolean; label?: string }> = {
  type: 'timeline/add-stack-events',
  label: ({ label, entries }) => label ?? (entries.length > 1 ? 'Add stack events' : `Add stack ${entries[0]?.event.kind ?? 'event'}`),
  apply: (doc, { entries, replace }) => {
    const touched = new Set<Id>();
    for (const { id, event } of entries) {
      if (!isCharacter(doc, id)) continue;
      const tracks = tracksOf(doc, id);
      if (replace && !touched.has(id)) tracks.stackEvents = [];
      touched.add(id);
      const list = (tracks.stackEvents ??= []);
      list.push(clean(structuredClone(event), doc.timeline.fps, doc.timeline.duration));
    }
    for (const id of touched) {
      const tracks = tracksOf(doc, id);
      tracks.stackEvents = sortStackEvents(plain(tracks.stackEvents ?? []));
      pruneTracks(doc, id);
    }
  },
};

export const moveStackEvents: Command<{ refs: StackEventRef[]; delta: number }> = {
  type: 'timeline/move-stack-events',
  label: ({ refs }) => (refs.length > 1 ? 'Move stack events' : 'Move stack event'),
  apply: (doc, { refs, delta }) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    const touched = new Set<Id>();
    for (const ref of refs) {
      const list = doc.timeline.tracks[ref.id]?.stackEvents;
      const event = list?.find((e) => e.id === ref.eventId);
      if (!event) continue;
      const before = event.t;
      event.t = snapToFrame(Math.min(Math.max(0, event.t + delta), doc.timeline.duration), doc.timeline.fps);
      if (event.collapse) event.collapse.t = Math.max(0, Math.round((event.collapse.t + event.t - before) * 1e6) / 1e6);
      touched.add(ref.id);
    }
    for (const id of touched) {
      const tracks = tracksOf(doc, id);
      tracks.stackEvents = sortStackEvents(plain(tracks.stackEvents ?? []));
    }
  },
};

export const updateStackEvents: Command<{ refs: StackEventRef[]; patch: StackEventPatch; label?: string }> = {
  type: 'timeline/update-stack-events',
  label: ({ label }) => label ?? 'Change stack event',
  apply: (doc, { refs, patch }) => {
    for (const ref of refs) {
      const list = doc.timeline.tracks[ref.id]?.stackEvents;
      const index = list?.findIndex((e) => e.id === ref.eventId) ?? -1;
      if (!list || index < 0) continue;
      list[index] = clean({ ...plain(list[index]!), ...structuredClone(patch) }, doc.timeline.fps, doc.timeline.duration);
    }
  },
};

export const deleteStackEvents: Command<{ refs: StackEventRef[]; label?: string }> = {
  type: 'timeline/delete-stack-events',
  label: ({ label, refs }) => label ?? (refs.length > 1 ? 'Delete stack events' : 'Delete stack event'),
  apply: (doc, { refs }) => {
    const touched = new Set<Id>();
    for (const ref of refs) {
      const tracks = doc.timeline.tracks[ref.id];
      if (!tracks?.stackEvents) continue;
      tracks.stackEvents = tracks.stackEvents.filter((e) => e.id !== ref.eventId);
      touched.add(ref.id);
    }
    for (const id of touched) pruneTracks(doc, id);
  },
};

/** Removes every stack event of the given characters (one step). */
export const clearStackEvents: Command<{ ids: Id[] }> = {
  type: 'timeline/clear-stack-events',
  label: () => 'Clear stack events',
  apply: (doc, { ids }) => {
    for (const id of ids) {
      const tracks = doc.timeline.tracks[id];
      if (!tracks?.stackEvents) continue;
      delete tracks.stackEvents;
      pruneTracks(doc, id);
    }
  },
};

/**
 * S4: a stack collapse — every earlier fall of the given members (and of `members`, the whole stack) is removed, then
 * the plan's falls are added (one step). Joins and leaves stay.
 */
export const setCollapse: Command<{ members: Id[]; entries: Array<{ id: Id; event: StackEvent }>; label?: string }> = {
  type: 'timeline/set-collapse',
  label: ({ label }) => label ?? 'Collapse the stack',
  apply: (doc, { members, entries }) => {
    const touched = new Set<Id>();
    for (const id of new Set([...members, ...entries.map((e) => e.id)])) {
      const tracks = doc.timeline.tracks[id];
      if (!tracks?.stackEvents) continue;
      tracks.stackEvents = tracks.stackEvents.filter((e) => e.kind !== 'fall');
      touched.add(id);
    }
    for (const { id, event } of entries) {
      if (!isCharacter(doc, id)) continue;
      const tracks = tracksOf(doc, id);
      (tracks.stackEvents ??= []).push(clean(structuredClone(event), doc.timeline.fps, doc.timeline.duration));
      touched.add(id);
    }
    for (const id of touched) {
      const tracks = tracksOf(doc, id);
      tracks.stackEvents = sortStackEvents(plain(tracks.stackEvents ?? []));
      pruneTracks(doc, id);
    }
  },
};

/** S4: removes the falls of the given members (a collapse undone as a whole; one step). */
export const removeCollapse: Command<{ members: Id[] }> = {
  type: 'timeline/remove-collapse',
  label: () => 'Remove the stack collapse',
  apply: (doc, { members }) => {
    for (const id of members) {
      const tracks = doc.timeline.tracks[id];
      if (!tracks?.stackEvents) continue;
      tracks.stackEvents = tracks.stackEvents.filter((e) => e.kind !== 'fall');
      pruneTracks(doc, id);
    }
  },
};

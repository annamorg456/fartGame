// Audio row commands (SPEC §24, §26.1, P3): add clips (with the files they import), change, move and delete them.
// Every edit is one undo step; starts snap to frames inside the duration, trims and fades are clamped (`cleanClip`).
// Event-linked clips: deleting the clip forgets the link on its event; the event commands move and delete linked
// clips with their events (`shiftLinkedAudio`, `dropLinkedAudio`).
import type { Draft } from 'immer';
import type { AudioClip, AudioSource, SceneEvent } from '../../../animation/timeline/model.ts';
import { type AudioClipPatch, cleanClip } from '../../../audio/clips.ts';
import { sourceFileId } from '../../../audio/bases/types.ts';
import { referencedImports } from '../../../audio/groups.ts';
import type { Command } from '../../store.ts';
import type { Id, ImportedFile, SceneDoc } from '../../types.ts';
import { keptImports } from '../lookImports.ts';
import { plain } from './keys.ts';
import { clipSoundKey, followShape, rebaseShape } from '../../../audio/eventSound.ts';
import { eventShape } from '../../../particles/shape.ts';

const opts = (doc: Draft<SceneDoc> | SceneDoc) => ({ fps: doc.timeline.fps, duration: doc.timeline.duration, imports: doc.imports });

function allEvents(doc: Draft<SceneDoc>): SceneEvent[] {
  return Object.values(doc.timeline.tracks).flatMap((t) => (t.events ?? []) as SceneEvent[]);
}

/** V1: every list the clip commands edit: the Audio row, then the characters' Voice rows (§31.2). */
function clipLists(doc: Draft<SceneDoc>): AudioClip[][] {
  const lists: AudioClip[][] = [doc.timeline.audio];
  for (const tracks of Object.values(doc.timeline.tracks)) if (tracks.voice?.length) lists.push(tracks.voice);
  return lists;
}

/**
 * Imports no clip uses any more are dropped from the document (their bytes stay cached, so undo restores them).
 * SND1: files the project's my sounds and groups refer to are kept.
 */
export function pruneImports(doc: Draft<SceneDoc>): void {
  if (!doc.imports) return;
  const used = referencedImports(doc.sounds, doc.soundGroups);
  // SWIM1: images used by garment looks stay; B16: so do models, pinned imports and images used anywhere.
  for (const id of keptImports(doc)) used.add(id);
  for (const c of clipLists(doc).flat()) {
    const file = sourceFileId(c.source);
    if (file) used.add(file);
  }
  for (const id of Object.keys(doc.imports)) if (!used.has(id)) delete doc.imports[id];
  if (Object.keys(doc.imports).length === 0) delete doc.imports;
}

const sortClips = (list: AudioClip[]): void => {
  list.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
};

/** Adds clips to the timeline (linked clips must name an existing event; it gets `linkedAudioId`). */
export function insertClips(doc: Draft<SceneDoc>, clips: readonly AudioClip[], imports: readonly ImportedFile[] = []): void {
  for (const file of imports) {
    doc.imports ??= {};
    doc.imports[file.id] ??= plain(file);
  }
  const events = new Map(allEvents(doc).map((e) => [e.id, e]));
  for (const clip of clips) {
    if (doc.timeline.audio.some((c) => c.id === clip.id)) continue;
    const event = clip.linkedEventId ? events.get(clip.linkedEventId) : undefined;
    if (clip.linkedEventId && !event) continue;
    doc.timeline.audio.push(cleanClip(plain(clip), {}, opts(doc)));
    if (event) event.linkedAudioId = clip.id;
  }
  sortClips(doc.timeline.audio);
}

export const addAudioClips: Command<{ clips: AudioClip[]; imports?: ImportedFile[]; label?: string }> = {
  type: 'timeline/add-audio',
  label: ({ label, clips }) => label ?? (clips.length > 1 ? 'Add sounds' : 'Add sound'),
  apply: (doc, { clips, imports }) => insertClips(doc, clips, imports),
};

export const updateAudioClips: Command<{ ids: Id[]; patch: AudioClipPatch; coalesce?: string; label?: string; imports?: ImportedFile[] }> = {
  type: 'timeline/update-audio',
  label: ({ label }) => label ?? 'Change sound',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch, imports }) => {
    // SND2: a new source may play a file (the `file` base) the project does not have yet.
    for (const file of imports ?? []) {
      doc.imports ??= {};
      doc.imports[file.id] ??= plain(file);
    }
    for (const list of clipLists(doc)) {
      for (let i = 0; i < list.length; i++) {
        const clip = list[i]!;
        if (ids.includes(clip.id)) list[i] = cleanClip(plain(clip), plain(patch), opts(doc));
      }
      sortClips(list);
    }
    pruneImports(doc);
  },
};

/** Moves clips by `delta` seconds (snapped to frames, inside the duration). */
export const moveAudioClips: Command<{ ids: Id[]; delta: number }> = {
  type: 'timeline/move-audio',
  label: ({ ids }) => (ids.length > 1 ? 'Move sounds' : 'Move sound'),
  apply: (doc, { ids, delta }) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    for (const list of clipLists(doc)) {
      for (let i = 0; i < list.length; i++) {
        const clip = list[i]!;
        if (ids.includes(clip.id)) list[i] = cleanClip(plain(clip), { start: clip.start + delta }, opts(doc));
      }
      sortClips(list);
    }
  },
};

/** Trims a clip edge by dragging: `edge` 'in' moves the start with the trim, 'out' only shortens the end. */
export const trimAudioClip: Command<{ id: Id; edge: 'in' | 'out'; delta: number }> = {
  type: 'timeline/trim-audio',
  label: () => 'Trim sound',
  apply: (doc, { id, edge, delta }) => {
    const list = clipLists(doc).find((l) => l.some((c) => c.id === id)) ?? doc.timeline.audio;
    const i = list.findIndex((c) => c.id === id);
    const clip = list[i];
    if (!clip || !Number.isFinite(delta) || delta === 0) return;
    if (edge === 'out') {
      list[i] = cleanClip(plain(clip), { trimOut: clip.trimOut - delta }, opts(doc));
      return;
    }
    // Keep the source aligned: the start moves by the amount actually trimmed.
    const trimmed = cleanClip(plain(clip), { trimIn: clip.trimIn + delta }, opts(doc));
    const moved = trimmed.trimIn - clip.trimIn;
    list[i] = cleanClip(trimmed, { start: clip.start + moved }, opts(doc));
    sortClips(list);
  },
};

export const deleteAudioClips: Command<{ ids: Id[] }> = {
  type: 'timeline/delete-audio',
  label: ({ ids }) => (ids.length > 1 ? 'Delete sounds' : 'Delete sound'),
  apply: (doc, { ids }) => {
    doc.timeline.audio = doc.timeline.audio.filter((c) => !ids.includes(c.id));
    for (const tracks of Object.values(doc.timeline.tracks)) {
      if (!tracks.voice?.some((c) => ids.includes(c.id))) continue;
      tracks.voice = tracks.voice.filter((c) => !ids.includes(c.id));
      if (tracks.voice.length === 0) delete tracks.voice;
    }
    for (const e of allEvents(doc)) if (e.linkedAudioId && ids.includes(e.linkedAudioId)) delete e.linkedAudioId;
    pruneImports(doc);
  },
};

/** SND1: gives a clip another sound (the editor's Apply, a group's new pick), keeping its place, trims and fades. */
export function updateClipSource(doc: Draft<SceneDoc>, id: Id, source: AudioSource, soundId?: string): void {
  const list = doc.timeline.audio;
  const i = list.findIndex((c) => c.id === id);
  const clip = list[i];
  if (!clip) return;
  list[i] = cleanClip(plain(clip), { source: plain(source), soundId }, opts(doc));
  pruneImports(doc);
}

/**
 * P6 (§22.6): the clip linked to `event` follows its shape (unless the user edited its sound). `source`: a new sound
 * for it (a group's new pick), which becomes the base the shape applies to.
 */
export function followEventShape(doc: Draft<SceneDoc>, event: SceneEvent, source?: AudioSource, soundId?: string): void {
  const list = doc.timeline.audio;
  const i = list.findIndex((c) => c.linkedEventId === event.id);
  const clip = list[i];
  if (!clip) return;
  const shape = eventShape(event);
  const shaped = source ? rebaseShape(plain(clip), plain(source), shape) : followShape(plain(clip), shape);
  if (!shaped) {
    if (source) updateClipSource(doc, clip.id, source, soundId);
    return;
  }
  const next = cleanClip(shaped, { source: shaped.source, volume: shaped.volume, ...(source ? { soundId } : {}) }, opts(doc));
  if (shaped.shapeFollow) next.shapeFollow = { ...shaped.shapeFollow, key: clipSoundKey(next) };
  list[i] = next;
  pruneImports(doc);
}

/** Event commands: moves the clip linked to `event` by `delta` seconds (so the sound keeps its offset). */
export function shiftLinkedAudio(doc: Draft<SceneDoc>, event: SceneEvent, delta: number): void {
  if (!event.linkedAudioId || delta === 0) return;
  const list = doc.timeline.audio;
  const i = list.findIndex((c) => c.id === event.linkedAudioId);
  const clip = list[i];
  if (!clip) return;
  list[i] = cleanClip(plain(clip), { start: clip.start + delta }, opts(doc));
  sortClips(list);
}

/** Event commands: removes the clips linked to deleted events. */
export function dropLinkedAudio(doc: Draft<SceneDoc>, eventIds: ReadonlySet<Id>): void {
  if (doc.timeline.audio.some((c) => c.linkedEventId && eventIds.has(c.linkedEventId))) {
    doc.timeline.audio = doc.timeline.audio.filter((c) => !c.linkedEventId || !eventIds.has(c.linkedEventId));
  }
}

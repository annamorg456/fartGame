// Voice row commands (SPEC §31.2, V1): add voice lines to a character (with the files they import and their stored
// envelopes) and change their talk settings. Moving, trimming, volume, fades and deleting go through the Audio row
// commands (audio.ts), which edit the Voice rows too. Every edit is one undo step.
// T2 (§31.6): empty voice slots: added by templates (and "Add empty slot"), filled by adding lines with `slotId` (the
// slot goes, its talk settings carry over), or removed.
import type { AudioClip, VoiceSlot } from '../../../animation/timeline/model.ts';
import { cleanClip } from '../../../audio/clips.ts';
import { cleanTalk, type TalkSettings } from '../../../audio/voice.ts';
import type { Command } from '../../store.ts';
import type { Id, ImportedFile } from '../../types.ts';
import { plain, pruneTracks } from './keys.ts';

const sortClips = (list: AudioClip[]): void => {
  list.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
};

const r4 = (v: number): number => Math.round(v * 10000) / 10000;

export const addVoiceLines: Command<{ entityId: Id; clips: AudioClip[]; imports?: ImportedFile[]; slotId?: Id; label?: string }> = {
  type: 'timeline/add-voice',
  label: ({ label, clips }) => label ?? (clips.length > 1 ? 'Add voice lines' : 'Add voice line'),
  apply: (doc, { entityId, clips, imports, slotId }) => {
    if (doc.entities[entityId]?.kind !== 'character') return;
    for (const file of imports ?? []) {
      doc.imports ??= {};
      const known = doc.imports[file.id];
      if (!known) doc.imports[file.id] = plain(file);
      else {
        if (file.envelope && !known.envelope) known.envelope = plain(file.envelope);
        if (file.bands && !known.bands) known.bands = plain(file.bands);
      }
    }
    const tracks = (doc.timeline.tracks[entityId] ??= {});
    const list = (tracks.voice ??= []);
    const o = { fps: doc.timeline.fps, duration: doc.timeline.duration, imports: doc.imports };
    // T2: filling a slot gives the lines the slot's talk settings and removes it.
    const slot = slotId ? tracks.voiceSlots?.find((s) => s.id === slotId) : undefined;
    const slotTalk = slot?.talk ? plain(slot.talk) : undefined;
    for (const clip of clips) {
      if (list.some((c) => c.id === clip.id)) continue;
      list.push(cleanClip({ ...plain(clip), timeBase: 'scene', talk: cleanTalk(slotTalk ?? clip.talk) }, {}, o));
    }
    sortClips(list);
    if (slot && tracks.voiceSlots) {
      tracks.voiceSlots = tracks.voiceSlots.filter((s) => s.id !== slot.id);
      if (tracks.voiceSlots.length === 0) delete tracks.voiceSlots;
    }
  },
};

/** Changes the talk settings of voice lines (slider drags coalesce by `coalesce`). */
export const updateVoiceTalk: Command<{ ids: Id[]; patch: Partial<TalkSettings>; coalesce?: string; label?: string }> = {
  type: 'timeline/update-voice-talk',
  label: ({ label }) => label ?? 'Change voice line',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch }) => {
    for (const tracks of Object.values(doc.timeline.tracks)) {
      for (const clip of tracks.voice ?? []) {
        if (ids.includes(clip.id)) clip.talk = cleanTalk({ ...plain(clip.talk ?? cleanTalk(undefined)), ...patch });
      }
    }
  },
};

/** T2: cleans a voice slot (start inside the timeline, length 0.1–60 s, label trimmed, talk clamped). */
export function cleanVoiceSlot(slot: VoiceSlot, duration: number): VoiceSlot {
  const start = r4(Math.min(Math.max(0, Number.isFinite(slot.start) ? slot.start : 0), duration));
  const length = r4(Math.min(60, Math.max(0.1, Number.isFinite(slot.length) ? slot.length : 2)));
  const label = slot.label?.trim().slice(0, 120);
  return { id: slot.id, start, length, ...(label ? { label } : {}), ...(slot.talk ? { talk: cleanTalk(slot.talk) } : {}) };
}

/** T2: adds empty voice slots to characters (one step). */
export const addVoiceSlots: Command<{ entries: Array<{ id: Id; slot: VoiceSlot }>; label?: string }> = {
  type: 'timeline/add-voice-slots',
  label: ({ label, entries }) => label ?? (entries.length > 1 ? 'Add voice slots' : 'Add voice slot'),
  apply: (doc, { entries }) => {
    for (const { id, slot } of entries) {
      if (doc.entities[id]?.kind !== 'character') continue;
      const tracks = (doc.timeline.tracks[id] ??= {});
      const list = (tracks.voiceSlots ??= []);
      if (list.some((s) => s.id === slot.id)) continue;
      list.push(cleanVoiceSlot(plain(slot), doc.timeline.duration));
      list.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    }
  },
};

/** T2: removes voice slots (one step). */
export const removeVoiceSlots: Command<{ refs: Array<{ id: Id; slotId: Id }>; label?: string }> = {
  type: 'timeline/remove-voice-slots',
  label: ({ label, refs }) => label ?? (refs.length > 1 ? 'Remove voice slots' : 'Remove voice slot'),
  apply: (doc, { refs }) => {
    const touched = new Set<Id>();
    for (const { id, slotId } of refs) {
      const tracks = doc.timeline.tracks[id];
      if (!tracks?.voiceSlots) continue;
      tracks.voiceSlots = tracks.voiceSlots.filter((s) => s.id !== slotId);
      if (tracks.voiceSlots.length === 0) delete tracks.voiceSlots;
      touched.add(id);
    }
    for (const id of touched) pruneTracks(doc, id);
  },
};

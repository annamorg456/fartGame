// Sound commands (SPEC §24.2, SND1): copy my sounds, groups and their files into the project when they are used
// (`mergeSoundBundle`), choose an event's sound (one sound or a group; its linked clip gets the resolved sound in the
// same undo step), set a character's fart sound override, and keep / drop the project's sound copies.
import type { Draft } from 'immer';
import type { AudioClip, AudioSource, SceneEvent } from '../../animation/timeline/model.ts';
import type { SoundBundle, SoundChoice } from '../../audio/groups.ts';
import type { Command } from '../store.ts';
import type { Id, SceneDoc } from '../types.ts';
import { insertClips, updateClipSource } from './timeline/audio.ts';
import type { EventRef } from './timeline/events.ts';
import { plain } from './timeline/keys.ts';

/** Copies a bundle into the document (existing copies are refreshed with the library's current version). */
export function mergeSoundBundle(doc: Draft<SceneDoc>, bundle: SoundBundle | undefined): void {
  if (!bundle) return;
  for (const file of bundle.imports) {
    doc.imports ??= {};
    doc.imports[file.id] ??= plain(file);
  }
  for (const sound of bundle.sounds) {
    doc.sounds ??= {};
    doc.sounds[sound.id] = plain(sound);
  }
  for (const group of bundle.groups) {
    doc.soundGroups ??= {};
    doc.soundGroups[group.id] = plain(group);
  }
}

const findEvent = (doc: Draft<SceneDoc>, ref: EventRef): SceneEvent | undefined =>
  doc.timeline.tracks[ref.id]?.events?.find((e) => e.id === ref.eventId) as SceneEvent | undefined;

export interface EventSoundEntry {
  ref: EventRef;
  /** The event's choice; null = the particle preset's sound (P3). Undefined = unchanged. */
  choice?: SoundChoice | null;
  /** The resolved sound for its linked clip (created when missing); null removes the linked clip. Undefined = unchanged. */
  audio?: { source: AudioSource; soundId?: string; clip?: AudioClip } | null;
}

/** Sets events' sound choices and their linked clips' sounds in one undo step (Reroll, New seed, group changes). */
export const setEventSounds: Command<{ entries: EventSoundEntry[]; bundle?: SoundBundle; label?: string }> = {
  type: 'sound/set-event-sounds',
  label: ({ label }) => label ?? 'Change event sound',
  apply: (doc, { entries, bundle }) => {
    mergeSoundBundle(doc, bundle);
    for (const { ref, choice, audio } of entries) {
      const event = findEvent(doc, ref);
      if (!event) continue;
      if (choice === null) delete event.sound;
      else if (choice) event.sound = plain(choice);
      if (audio === undefined) continue;
      const linked = event.linkedAudioId ? doc.timeline.audio.find((c) => c.id === event.linkedAudioId) : undefined;
      if (audio === null) {
        if (linked) doc.timeline.audio = doc.timeline.audio.filter((c) => c.id !== linked.id);
        delete event.linkedAudioId;
      } else if (linked) {
        updateClipSource(doc, linked.id, audio.source, audio.soundId);
      } else if (audio.clip) {
        insertClips(doc, [{ ...plain(audio.clip), source: plain(audio.source), linkedEventId: event.id, ...(audio.soundId ? { soundId: audio.soundId } : {}) }]);
      }
    }
  },
};

/** A character's fart sound override (null = the Fart controls' default). */
export const setCharacterFartSound: Command<{ ids: Id[]; choice: SoundChoice | null; bundle?: SoundBundle }> = {
  type: 'sound/set-character-fart-sound',
  label: () => 'Change fart sounds',
  apply: (doc, { ids, choice, bundle }) => {
    mergeSoundBundle(doc, bundle);
    for (const id of ids) {
      const e = doc.entities[id];
      if (e?.kind !== 'character') continue;
      if (choice) e.fartSound = plain(choice);
      else delete e.fartSound;
    }
  },
};

/** Copies sounds and groups into the project without using them yet (Library → Sounds "Use in this project"). */
export const addProjectSounds: Command<{ bundle: SoundBundle; label?: string }> = {
  type: 'sound/add-project-sounds',
  label: ({ label }) => label ?? 'Add sounds to the project',
  apply: (doc, { bundle }) => mergeSoundBundle(doc, bundle),
};

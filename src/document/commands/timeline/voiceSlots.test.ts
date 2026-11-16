// T2 (SPEC §31.6): empty voice slots: added, filled by dropped audio (the line starts there with the slot's talk
// settings and the slot goes, one undo step), removed, and kept through a save and load.
import { describe, expect, it } from 'vitest';
import { createFileClip } from '../../../audio/clips.ts';
import { importedAudio } from '../../../audio/decode.ts';
import { cleanTalk } from '../../../audio/voice.ts';
import { createCharacter, createEmptyDocument } from '../../factory.ts';
import { parseProject, serializeProject } from '../../serialize.ts';
import { createDocStore } from '../../store.ts';
import { addEntity } from '../entities.ts';
import { addVoiceLines, addVoiceSlots, cleanVoiceSlot, removeVoiceSlots } from './voice.ts';

function setup() {
  const docs = createDocStore(createEmptyDocument('T', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createCharacter('c', 'male', 'Man') });
  docs.dispatch(addVoiceSlots, { entries: [{ id: 'c', slot: { id: 's', start: 2.5, length: 3, label: 'Squished: "Get off!"', talk: cleanTalk({ nods: 0.9, sensitivity: 1.4 }) } }] });
  return { docs, doc: () => docs.store.getState().doc };
}

const file = importedAudio({ hash: 'cd'.repeat(16), name: 'help.mp3', format: 'mp3', bytes: 10, duration: 2 });

describe('voice slots', () => {
  it('adds a slot on a character (not on other entities) and cleans it', () => {
    const { doc } = setup();
    expect(doc().timeline.tracks.c?.voiceSlots).toEqual([{ id: 's', start: 2.5, length: 3, label: 'Squished: "Get off!"', talk: cleanTalk({ nods: 0.9, sensitivity: 1.4 }) }]);
    expect(cleanVoiceSlot({ id: 'x', start: -3, length: 900, label: '  hi  ' }, 10)).toEqual({ id: 'x', start: 0, length: 60, label: 'hi' });
  });

  it('dropping audio on a slot fills it: the slot goes, its talk settings carry over (one undo step)', () => {
    const { docs, doc } = setup();
    const clip = { ...createFileClip('v', file, 2.5), talk: cleanTalk(undefined) };
    docs.dispatch(addVoiceLines, { entityId: 'c', clips: [clip], imports: [file], slotId: 's' });
    const tracks = doc().timeline.tracks.c;
    expect(tracks?.voiceSlots).toBeUndefined();
    expect(tracks?.voice?.[0]).toMatchObject({ id: 'v', start: 2.5 });
    expect(tracks?.voice?.[0]?.talk).toMatchObject({ nods: 0.9, sensitivity: 1.4 });
    docs.undo();
    expect(doc().timeline.tracks.c?.voiceSlots?.length).toBe(1);
    expect(doc().timeline.tracks.c?.voice ?? []).toHaveLength(0);
  });

  it('removes a slot and keeps slots through a save and load', () => {
    const { docs, doc } = setup();
    const back = parseProject(serializeProject(doc()));
    expect(back.timeline.tracks.c?.voiceSlots?.[0]).toMatchObject({ id: 's', start: 2.5, length: 3 });
    docs.dispatch(removeVoiceSlots, { refs: [{ id: 'c', slotId: 's' }] });
    expect(doc().timeline.tracks.c).toBeUndefined();
  });
});

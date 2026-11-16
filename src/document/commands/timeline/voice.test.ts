// V1 (SPEC §31.2): voice lines on a character's Voice row, edited by the voice and audio commands, saved and loaded.
import { describe, expect, it } from 'vitest';
import { createFileClip } from '../../../audio/clips.ts';
import { importedAudio } from '../../../audio/decode.ts';
import { cleanTalk } from '../../../audio/voice.ts';
import { voiceClips } from '../../../audio/voiceClips.ts';
import { createCharacter, createEmptyDocument } from '../../factory.ts';
import { parseProject, serializeProject } from '../../serialize.ts';
import { createDocStore } from '../../store.ts';
import { addEntity } from '../entities.ts';
import { deleteAudioClips, moveAudioClips, trimAudioClip, updateAudioClips } from './audio.ts';
import { addVoiceLines, updateVoiceTalk } from './voice.ts';

function setup() {
  const docs = createDocStore(createEmptyDocument('T', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createCharacter('c', 'female', 'Woman') });
  const file = { ...importedAudio({ hash: 'ab'.repeat(16), name: 'line.mp3', format: 'mp3', bytes: 10, duration: 3 }),
    envelope: { path: `assets/voice/${'ab'.repeat(8)}.env`, rate: 100 as const, frames: 300 } };
  const clip = { ...createFileClip('v', file, 1), talk: cleanTalk(undefined) };
  docs.dispatch(addVoiceLines, { entityId: 'c', clips: [clip], imports: [file] });
  return { docs, doc: () => docs.store.getState().doc, file };
}

describe('voice lines', () => {
  it('adds a line with its file and envelope record, scene time and talk settings', () => {
    const { doc, file } = setup();
    const line = doc().timeline.tracks.c?.voice?.[0];
    expect(line?.timeBase).toBe('scene');
    expect(line?.talk?.sensitivity).toBe(1);
    expect(doc().imports?.[file.id]?.envelope?.path).toBe(file.envelope.path);
    expect(voiceClips(doc()).map((c) => c.id)).toEqual(['v']);
  });

  it('moves, trims, changes and deletes through the audio commands (one undo step each)', () => {
    const { docs, doc, file } = setup();
    docs.dispatch(moveAudioClips, { ids: ['v'], delta: 0.5 });
    expect(doc().timeline.tracks.c?.voice?.[0]?.start).toBe(1.5);
    docs.dispatch(trimAudioClip, { id: 'v', edge: 'out', delta: -1 });
    expect(doc().timeline.tracks.c?.voice?.[0]?.trimOut).toBe(1);
    docs.dispatch(updateAudioClips, { ids: ['v'], patch: { volume: 0.5, timeBase: 'output' } });
    const line = doc().timeline.tracks.c?.voice?.[0];
    expect(line?.volume).toBe(0.5);
    expect(line?.timeBase).toBe('scene');
    expect(line?.talk).toBeDefined();
    docs.dispatch(updateVoiceTalk, { ids: ['v'], patch: { sensitivity: 2, gesture: true } });
    expect(doc().timeline.tracks.c?.voice?.[0]?.talk).toMatchObject({ sensitivity: 2, gesture: true });
    docs.dispatch(deleteAudioClips, { ids: ['v'] });
    expect(doc().timeline.tracks.c?.voice).toBeUndefined();
    expect(doc().imports?.[file.id]).toBeUndefined();
    docs.undo();
    expect(doc().timeline.tracks.c?.voice?.length).toBe(1);
    expect(doc().imports?.[file.id]).toBeDefined();
  });

  it('survives a save and load', () => {
    const { docs, doc, file } = setup();
    docs.dispatch(updateVoiceTalk, { ids: ['v'], patch: { maxOpen: 0.5, nods: 0 } });
    const back = parseProject(serializeProject(doc()));
    expect(back.timeline.tracks.c?.voice?.[0]?.talk).toMatchObject({ maxOpen: 0.5, nods: 0 });
    expect(back.imports?.[file.id]?.envelope?.frames).toBe(300);
  });
});

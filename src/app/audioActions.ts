// Sound actions (SPEC §24, P3): previews (presets, clips, the Fart button), sounds placed at the playhead, imported
// MP3/WAV/OGG files (picked or dropped on the Audio row; one undo step per drop), the linked sound of new fart events
// (on by default) and the Audio row selection. The LiveMixer and the buffer cache are shared with live playback.
import type { AudioClip, AudioSource, SceneEvent } from '../animation/timeline/model.ts';
import { assetUrl } from '../assets/registry.ts';
import { LIBRARY_FILES, RecordingStore } from '../audio/bases/library.ts';
import { BufferCache } from '../audio/buffers.ts';
import { followShape, shapeSource, shapeVolume } from '../audio/eventSound.ts';
import { eventShape, type FartShape } from '../particles/shape.ts';
import { createFileClip, createSynthClip } from '../audio/clips.ts';
import { AUDIO_ACCEPT, importAudioFile } from '../audio/decode.ts';
import { LiveMixer } from '../audio/mixer.ts';
import { soundPreset, synthSource } from '../audio/presets.ts';
import { addAudioClips, deleteAudioClips } from '../document/commands/timeline/audio.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, ImportedFile } from '../document/types.ts';
import { projectAssets } from '../persistence/projectAssets.ts';
import { useSoundSettings } from './audioSettings.ts';
import { editor } from './editorStore.ts';
import { eventClip, fartChoiceFor, previousSoundOn, resolveEventSound } from './eventSounds.ts';
import { playback } from './playback.ts';
import { appLookup } from './soundLibraryActions.ts';

export const mixer = new LiveMixer();
/**
 * SND2: the real fart recordings (library.json at startup, WAVs on first use). Follow-up #38: plus the recorded sound
 * library (voices, foley, ambiences) in the same store.
 */
export const fartRecordings = new RecordingStore(async (path) => {
  const response = await fetch(assetUrl(path));
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return new Uint8Array(await response.arrayBuffer());
}, LIBRARY_FILES);
void fartRecordings.loadLibrary();
export const soundBuffers = new BufferCache((file) => projectAssets.load(file), fartRecordings);

export { useSoundSettings } from './audioSettings.ts';

export const randomSoundSeed = (): number => Math.floor(Math.random() * 1_000_000);

/** Plays a source once now (exclusive: stops the previous preview). */
export async function previewSource(source: AudioSource, volume = 1): Promise<void> {
  if (useSoundSettings.getState().muted) return;
  mixer.context();
  const buffer = await soundBuffers.load(source, docs.store.getState().doc.imports);
  if (buffer) mixer.preview(buffer, { volume, exclusive: true });
}

export function previewPreset(presetId: string, seed = randomSoundSeed()): void {
  void previewSource(synthSource(presetId, seed));
}

/**
 * The Fart button's sound (SPEC §22.4 live preview): the character's sound or group (SND1), else the particle preset's.
 */
export function previewFartSound(particlePresetId: string, seed: number, characterId?: Id, t = playback.get().time, shape?: FartShape): void {
  if (!useSoundSettings.getState().linkEvents) return;
  const d = docs.store.getState().doc;
  const avoid = characterId ? previousSoundOn(d, characterId, t) : undefined;
  const source = resolveEventSound({ presetId: particlePresetId, seed }, fartChoiceFor(characterId, d), appLookup(), avoid).source;
  // P6: the preview sounds like the shaped marker would.
  void previewSource(shapeSource(source, shape), Math.min(1, shapeVolume(1, shape)));
}

/**
 * The linked sound of a new fart event (SPEC §24: every fart event gets one, on by default), or undefined. SND1: the
 * event's sound choice resolves here (a group picks by seed, skipping the previous sound on `entityId`).
 */
export function linkedSoundFor(event: SceneEvent, entityId?: Id): AudioClip | undefined {
  if (!useSoundSettings.getState().linkEvents) return undefined;
  const d = docs.store.getState().doc;
  const avoid = entityId ? previousSoundOn(d, entityId, event.t) : undefined;
  const clip = eventClip(createId(), event.id, event.t, resolveEventSound(event, event.sound, appLookup(), avoid));
  // P6: the sound follows the marker's shape (§22.6).
  return event.shape || event.sizeScale !== 1 ? followShape(clip, eventShape(event)) ?? clip : clip;
}

/** Selects Audio row clips (and nothing else on the timeline). */
export function selectAudio(ids: Id[]): void {
  playback.set({ selectedAudio: ids, selectedKeys: [], selectedBlocks: [], selectedEvents: [] });
}

/** A synth sound at `t` (default the playhead), selected. */
export function addSoundAt(presetId: string, t = playback.get().time): void {
  const preset = soundPreset(presetId);
  if (!preset) return;
  const clip = createSynthClip(createId(), presetId, t, randomSoundSeed());
  docs.dispatch(addAudioClips, { clips: [clip], label: `Add sound: ${preset.label}` });
  selectAudio([clip.id]);
}

/** Imports audio files and places them on the Audio row at `t` (one after another), in one undo step. */
export async function importSounds(files: ReadonlyArray<Blob & { name: string }>, t = playback.get().time): Promise<void> {
  const clips: AudioClip[] = [];
  const imports: ImportedFile[] = [];
  let at = t;
  for (const file of files) {
    try {
      const done = await importAudioFile(file);
      projectAssets.put(done.file, done.bytes);
      soundBuffers.putFile(done.file.id, done.buffer);
      imports.push(done.file);
      clips.push(createFileClip(createId(), done.file, at));
      at += done.file.duration;
    } catch (error) {
      editor.showError('Could not import the sound', error);
    }
  }
  if (!clips.length) return;
  docs.dispatch(addAudioClips, { clips, imports, label: clips.length > 1 ? 'Import sounds' : `Import sound: ${imports[0]?.name ?? ''}` });
  selectAudio(clips.map((c) => c.id));
  const long = Math.max(...imports.map((f) => f.duration));
  if (at > docs.store.getState().doc.timeline.duration) {
    editor.toast(`The sound is ${long.toFixed(1)} s long; the timeline ends at ${docs.store.getState().doc.timeline.duration} s (Duration in the transport)`);
  }
}

/** Opens the file picker for MP3/WAV/OGG files. */
export function pickSounds(t = playback.get().time): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = AUDIO_ACCEPT;
  input.multiple = true;
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.remove();
    if (files.length) void importSounds(files, t);
  });
  document.body.append(input);
  input.click();
}

/** Delete key on the Audio row selection. Returns true when something was deleted. */
export function deleteSelectedAudio(): boolean {
  const ids = playback.get().selectedAudio;
  if (!ids.length) return false;
  docs.dispatch(deleteAudioClips, { ids });
  playback.set({ selectedAudio: [] });
  return true;
}

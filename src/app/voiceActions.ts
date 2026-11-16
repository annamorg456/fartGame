// Voice lines in the app (SPEC §31, V1): "Add voice line" (picked files, or files dropped on a character's Voice row)
// imports the audio like the Audio row does, computes its 100 Hz RMS envelope once and stores it with the project
// (`assets/voice/<hash>.env`), and places the line on the character's Voice row in one undo step. The envelope cache
// gives the viewport the stored envelopes (a missing one is recomputed from the audio) and bumps `useVoiceEnvelopes`
// when one arrives.
import { create } from 'zustand';
import type { AudioClip, VoiceSlot } from '../animation/timeline/model.ts';
import { type TalkLine, talkLine } from '../animation/talk.ts';
import { clipLength, createFileClip } from '../audio/clips.ts';
import { AUDIO_ACCEPT, importAudioFile } from '../audio/decode.ts';
import { bandsPath, bufferBands } from '../audio/bands.ts';
import { bufferEnvelope, decodeEnvelope, encodeEnvelope, ENVELOPE_RATE, envelopePath } from '../audio/envelope.ts';
import { cleanTalk } from '../audio/voice.ts';
import { addVoiceLines as addVoiceLinesCommand, addVoiceSlots, removeVoiceSlots } from '../document/commands/timeline/voice.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, ImportedFile } from '../document/types.ts';
import { projectAssets } from '../persistence/projectAssets.ts';
import { selectAudio, soundBuffers } from './audioActions.ts';
import { editor } from './editorStore.ts';
import { playback } from './playback.ts';

type Imports = Readonly<Record<string, ImportedFile>> | undefined;

/** Bumped whenever an envelope becomes available (views rebuild their talk lines). */
export const useVoiceEnvelopes = create<{ version: number }>(() => ({ version: 0 }));

const envelopes = new Map<Id, Float32Array>();
const loading = new Set<Id>();
/** QR5: band energies (lip sync v2), like the envelopes. */
const bandsCache = new Map<Id, Float32Array>();
const bandsLoading = new Set<Id>();

function ready(fileId: Id, env: Float32Array): void {
  envelopes.set(fileId, env);
  useVoiceEnvelopes.setState((s) => ({ version: s.version + 1 }));
}

async function loadEnvelope(file: ImportedFile): Promise<void> {
  let env: Float32Array | null = null;
  if (file.envelope) {
    const bytes = await projectAssets.loadPath(file.envelope.path);
    if (bytes?.length) env = decodeEnvelope(bytes);
  }
  if (!env) {
    // Not stored (or lost): recompute it from the audio once and keep it for the next save.
    const buffer = await soundBuffers.load({ type: 'file', assetId: file.id }, docs.store.getState().doc.imports);
    if (!buffer) return;
    env = bufferEnvelope(buffer);
    const path = envelopePath(file.path);
    if (path) projectAssets.putPath(path, encodeEnvelope(env));
  }
  ready(file.id, env);
}

async function loadBands(file: ImportedFile): Promise<void> {
  let bands: Float32Array | null = null;
  if (file.bands) {
    const bytes = await projectAssets.loadPath(file.bands.path);
    if (bytes?.length) bands = decodeEnvelope(bytes);
  }
  if (!bands) {
    // Not stored (lines added before QR5, or lost): computed from the audio once per session.
    const buffer = await soundBuffers.load({ type: 'file', assetId: file.id }, docs.store.getState().doc.imports);
    if (!buffer) return;
    bands = bufferBands(buffer);
    const path = file.bands?.path ?? null;
    if (path) projectAssets.putPath(path, encodeEnvelope(bands));
  }
  bandsCache.set(file.id, bands);
  useVoiceEnvelopes.setState((s) => ({ version: s.version + 1 }));
}

/** QR5: the band energies of an imported audio file (frames × 4), or null while they load (requested once). */
export function bandsOf(file: ImportedFile): Float32Array | null {
  const hit = bandsCache.get(file.id);
  if (hit) return hit;
  const bytes = file.bands ? projectAssets.get(file.bands.path) : undefined;
  if (bytes?.length) {
    const bands = decodeEnvelope(bytes);
    bandsCache.set(file.id, bands);
    return bands;
  }
  if (!bandsLoading.has(file.id)) {
    bandsLoading.add(file.id);
    void loadBands(file).catch(() => undefined).finally(() => bandsLoading.delete(file.id));
  }
  return null;
}

/** The envelope of an imported audio file, or null while it loads (it is requested once). */
export function envelopeOf(file: ImportedFile): Float32Array | null {
  const hit = envelopes.get(file.id);
  if (hit) return hit;
  const bytes = file.envelope ? projectAssets.get(file.envelope.path) : undefined;
  if (bytes?.length) {
    const env = decodeEnvelope(bytes);
    envelopes.set(file.id, env);
    return env;
  }
  if (!loading.has(file.id)) {
    loading.add(file.id);
    void loadEnvelope(file).catch(() => undefined).finally(() => loading.delete(file.id));
  }
  return null;
}

/** A character's voice lines ready to sample (lines whose envelope is still loading are left out until it arrives). */
export function talkLinesFor(voice: readonly AudioClip[] | undefined, imports: Imports): TalkLine[] {
  const out: TalkLine[] = [];
  for (const clip of voice ?? []) {
    if (clip.source.type !== 'file') continue;
    const file = imports?.[clip.source.assetId];
    const env = file ? envelopeOf(file) : null;
    // QR5: with the band energies the line also carries its mouth shapes (until they load, V1's amplitude mouth).
    if (env) out.push(talkLine(clip, env, clipLength(clip, imports), file ? bandsOf(file) : null));
  }
  return out;
}

/**
 * Imports audio files as voice lines of `entityId` at `t` (one after another), in one undo step. T2: with `slotId` the
 * lines fill that empty voice slot (its talk settings carry over and the slot goes, in the same step).
 */
export async function addVoiceLines(entityId: Id, files: ReadonlyArray<Blob & { name: string }>, t = playback.get().time, slotId?: Id): Promise<void> {
  const clips: AudioClip[] = [];
  const imports: ImportedFile[] = [];
  let at = t;
  for (const file of files) {
    try {
      const done = await importAudioFile(file);
      projectAssets.put(done.file, done.bytes);
      soundBuffers.putFile(done.file.id, done.buffer);
      const env = bufferEnvelope(done.buffer);
      const path = envelopePath(done.file.path);
      // QR5: the band energies for lip sync v2, stored next to the envelope.
      const bands = bufferBands(done.buffer);
      const bPath = bandsPath(done.file.path);
      const record: ImportedFile = {
        ...done.file,
        ...(path ? { envelope: { path, rate: ENVELOPE_RATE, frames: env.length } } : {}),
        ...(bPath ? { bands: { path: bPath, rate: ENVELOPE_RATE, frames: bands.length / 4 } } : {}),
      };
      if (path) projectAssets.putPath(path, encodeEnvelope(env));
      if (bPath) projectAssets.putPath(bPath, encodeEnvelope(bands));
      bandsCache.set(done.file.id, bands);
      ready(done.file.id, env);
      imports.push(record);
      clips.push({ ...createFileClip(createId(), record, at), timeBase: 'scene', fadeIn: 0, fadeOut: 0, talk: cleanTalk(undefined) });
      at += done.file.duration;
    } catch (error) {
      editor.showError('Could not add the voice line', error);
    }
  }
  if (!clips.length) return;
  const name = docs.store.getState().doc.entities[entityId]?.name ?? '';
  docs.dispatch(addVoiceLinesCommand, {
    entityId, clips, imports, ...(slotId ? { slotId } : {}),
    label: clips.length > 1 ? `Add voice lines: ${name}` : `Add voice line: ${imports[0]?.name ?? ''}`,
  });
  selectAudio(clips.map((c) => c.id));
  const duration = docs.store.getState().doc.timeline.duration;
  if (at > duration) editor.toast(`The voice line runs past the end of the timeline (${duration} s; Duration in the transport)`);
}

/** Opens the file picker for voice lines of `entityId` at `t` (default: the playhead). */
export function pickVoiceLines(entityId: Id, t = playback.get().time, slotId?: Id): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = AUDIO_ACCEPT;
  input.multiple = true;
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.remove();
    if (files.length) void addVoiceLines(entityId, files, t, slotId);
  });
  document.body.append(input);
  input.click();
}

/** T2 (§31.6): the empty voice slot of a character under scene time `t` (with a little slack), or null. */
export function voiceSlotAt(entityId: Id, t: number, slack = 0.1): VoiceSlot | null {
  const slots = docs.store.getState().doc.timeline.tracks[entityId]?.voiceSlots ?? [];
  return slots.find((s) => t >= s.start - slack && t <= s.start + s.length + slack) ?? null;
}

/** T2: fills an empty voice slot: files go in at the slot's start (picked when `files` is absent). */
export function fillVoiceSlot(entityId: Id, slot: VoiceSlot, files?: ReadonlyArray<Blob & { name: string }>): void {
  if (files?.length) void addVoiceLines(entityId, files, slot.start, slot.id);
  else pickVoiceLines(entityId, slot.start, slot.id);
}

/** T2: removes an empty voice slot (one undo step). */
export function removeVoiceSlot(entityId: Id, slotId: Id): void {
  docs.dispatch(removeVoiceSlots, { refs: [{ id: entityId, slotId }] });
}

/** T2: adds an empty voice slot at `t` (default: the playhead), 3 s long, for "Save as template" scenes. */
export function addVoiceSlotAt(entityId: Id, t = playback.get().time, label?: string): void {
  docs.dispatch(addVoiceSlots, { entries: [{ id: entityId, slot: { id: createId(), start: t, length: 3, ...(label ? { label } : {}) } }] });
}

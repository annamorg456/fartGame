import { describe, expect, it } from 'vitest';
import { addEntity } from '../document/commands/entities.ts';
import { applyAutoKey } from '../document/commands/timeline/autoKey.ts';
import { addAudioClips, deleteAudioClips, trimAudioClip, updateAudioClips } from '../document/commands/timeline/audio.ts';
import { addEvents, deleteEvents, moveEvents, updateEvents } from '../document/commands/timeline/events.ts';
import { createCharacter, createEmptyDocument } from '../document/factory.ts';
import { parseProject, serializeProject } from '../document/serialize.ts';
import { createDocStore } from '../document/store.ts';
import { createFartEvent } from '../particles/events.ts';
import { cleanClip, clipGainAt, clipLength, createFileClip, createSynthClip, packLanes } from './clips.ts';
import { audioFormatOf, importedAudio, sha256Hex, sniffAudio } from './decode.ts';
import { hashSamples, SAMPLE_RATE } from './dsp.ts';
import { planPlayback } from './mixer.ts';
import { CARTOON_FART_IDS, renderSound, SOUND_PRESETS as ALL_PRESETS, soundForParticlePreset, synthSource } from './presets.ts';

// SND2: the P3 checks cover the presets without a base (the cartoon synth and the effects); bases: bases.test.ts.
const SOUND_PRESETS = ALL_PRESETS.filter((p) => !p.base);

describe('sound synth (P3)', () => {
  it('same parameters and seed give the same buffer hash; another seed changes it', () => {
    for (const preset of SOUND_PRESETS) {
      const a = hashSamples(renderSound(synthSource(preset.id, 42)));
      const b = hashSamples(renderSound(synthSource(preset.id, 42)));
      const c = hashSamples(renderSound(synthSource(preset.id, 43)));
      expect(a, preset.id).toBe(b);
      expect(c, preset.id).not.toBe(a);
    }
  });

  it('renders exactly the preset length, finite, peaking at 0.9 × volume', () => {
    for (const preset of SOUND_PRESETS) {
      const samples = renderSound(synthSource(preset.id, 7));
      expect(samples.length, preset.id).toBe(Math.round(preset.params.length * SAMPLE_RATE));
      let peak = 0;
      let finite = true;
      for (const s of samples) {
        finite &&= Number.isFinite(s);
        peak = Math.max(peak, Math.abs(s));
      }
      expect(finite, preset.id).toBe(true);
      expect(peak, preset.id).toBeLessThanOrEqual(0.9 * preset.params.volume + 1e-6);
      expect(peak, preset.id).toBeGreaterThan(0.5 * 0.9 * preset.params.volume);
    }
  });

  it('has the six fart presets, all different', () => {
    expect(CARTOON_FART_IDS).toEqual(['fart.short', 'fart.long', 'fart.squeaky', 'fart.rumble', 'fart.silent', 'fart.cushion']);
    const hashes = new Set(CARTOON_FART_IDS.map((id) => hashSamples(renderSound(synthSource(id, 1)))));
    expect(hashes.size).toBe(6);
    // SND2: new events default to the real-based presets.
    expect(soundForParticlePreset('silent-deadly')).toBe('fart2.silent');
    expect(soundForParticlePreset('nope')).toBe('fart2.short');
  });
});

describe('audio clips (P3)', () => {
  const opts = { fps: 30, duration: 10, imports: undefined };

  it('cleans trims, fades, volume and start', () => {
    const base = createSynthClip('a', 'fart.long', 1, 3);
    const c = cleanClip(base, { trimIn: 1, trimOut: 5, fadeIn: 9, volume: 7, start: 1.01 }, opts);
    expect(c.trimIn).toBe(1);
    expect(c.trimOut).toBeCloseTo(2.4 - 1 - 0.02, 6);
    expect(clipLength(c, undefined)).toBeCloseTo(0.02, 6);
    expect(c.fadeIn).toBeCloseTo(0.02, 6);
    expect(c.volume).toBe(2);
    expect(c.start).toBe(1);
  });

  it('gain follows volume and linear fades', () => {
    const c = { ...createSynthClip('a', 'fart.long', 0, 3), volume: 0.5, fadeIn: 1, fadeOut: 1 };
    expect(clipGainAt(c, 0.5, 2.4)).toBeCloseTo(0.25);
    expect(clipGainAt(c, 1.2, 2.4)).toBeCloseTo(0.5);
    expect(clipGainAt(c, 2.4, 2.4)).toBeCloseTo(0);
    expect(clipGainAt(c, 3, 2.4)).toBe(0);
  });

  it('plans playback from a time inside a clip', () => {
    const c = { ...createSynthClip('a', 'fart.long', 1, 3), trimIn: 0.2, fadeOut: 0.5 };
    const late = createSynthClip('b', 'fart.short', 5, 3);
    const items = planPlayback([late, c], undefined, 2);
    expect(items.map((i) => i.clipId)).toEqual(['a', 'b']);
    const a = items[0]!;
    expect(a.when).toBe(0);
    expect(a.offset).toBeCloseTo(1.2);
    expect(a.duration).toBeCloseTo(2.2 - 1);
    expect(a.gains[0]).toEqual([0, 1]);
    expect(a.gains.at(-1)?.[1]).toBeCloseTo(0);
    expect(items[1]!.when).toBeCloseTo(3);
    expect(planPlayback([c], undefined, 3.3)).toHaveLength(0);
  });

  it('packs overlapping clips on separate lines', () => {
    const a = createSynthClip('a', 'fart.long', 0, 1);
    const b = createSynthClip('b', 'fart.short', 1, 1);
    const c = createSynthClip('c', 'fart.short', 3, 1);
    const { lanes, count } = packLanes([a, b, c], undefined);
    expect(count).toBe(2);
    expect([lanes.get('a'), lanes.get('b'), lanes.get('c')]).toEqual([0, 1, 0]);
  });
});

function setup() {
  const docs = createDocStore(createEmptyDocument('T', '2026-01-01T00:00:00.000Z'));
  docs.setAfterApply((draft, before, info) => {
    applyAutoKey(draft, before, { t: 0, autoKey: false }, info);
  });
  docs.dispatch(addEntity, { entity: createCharacter('c', 'female', 'Woman') });
  return { docs, doc: () => docs.store.getState().doc };
}

describe('event-linked sounds (P3)', () => {
  it('adds a linked clip with the event, moves it with the event and deletes it with the event', () => {
    const { docs, doc } = setup();
    const event = createFartEvent('e1', 1, { seed: 5 });
    docs.dispatch(addEvents, { entries: [{ id: 'c', event, audio: createSynthClip('s1', 'fart.short', 1, 5) }] });
    expect(doc().timeline.audio).toHaveLength(1);
    expect(doc().timeline.audio[0]?.linkedEventId).toBe('e1');
    expect(doc().timeline.tracks.c?.events?.[0]?.linkedAudioId).toBe('s1');
    docs.dispatch(moveEvents, { refs: [{ id: 'c', eventId: 'e1' }], delta: 1 });
    expect(doc().timeline.audio[0]?.start).toBe(2);
    docs.dispatch(updateEvents, { refs: [{ id: 'c', eventId: 'e1' }], patch: { t: 0.5 } });
    expect(doc().timeline.audio[0]?.start).toBe(0.5);
    docs.dispatch(deleteEvents, { refs: [{ id: 'c', eventId: 'e1' }] });
    expect(doc().timeline.audio).toHaveLength(0);
    docs.undo();
    expect(doc().timeline.audio).toHaveLength(1);
  });

  it('deleting the clip forgets the link; deleting the character drops its linked clips', () => {
    const { docs, doc } = setup();
    docs.dispatch(addEvents, { entries: [{ id: 'c', event: createFartEvent('e1', 1, { seed: 5 }), audio: createSynthClip('s1', 'fart.short', 1, 5) }] });
    docs.dispatch(deleteAudioClips, { ids: ['s1'] });
    expect(doc().timeline.tracks.c?.events?.[0]?.linkedAudioId).toBeUndefined();
    docs.undo();
    expect(doc().timeline.tracks.c?.events?.[0]?.linkedAudioId).toBe('s1');
    // A file saved without the character loads without its linked clip.
    const removed = structuredClone(doc());
    delete removed.entities.c;
    removed.order = removed.order.filter((id) => id !== 'c');
    const reloaded = parseProject(serializeProject(removed));
    expect(reloaded.timeline.audio).toHaveLength(0);
  });

  it('trims from the start keeping the source aligned, and edits clip fields', () => {
    const { docs, doc } = setup();
    docs.dispatch(addAudioClips, { clips: [createSynthClip('s', 'fart.long', 1, 2)] });
    docs.dispatch(trimAudioClip, { id: 's', edge: 'in', delta: 0.5 });
    expect(doc().timeline.audio[0]).toMatchObject({ start: 1.5, trimIn: 0.5 });
    docs.dispatch(trimAudioClip, { id: 's', edge: 'out', delta: -0.4 });
    expect(doc().timeline.audio[0]?.trimOut).toBeCloseTo(0.4);
    docs.dispatch(updateAudioClips, { ids: ['s'], patch: { volume: 0.5, fadeIn: 0.2, timeBase: 'output' } });
    expect(doc().timeline.audio[0]).toMatchObject({ volume: 0.5, fadeIn: 0.2, timeBase: 'output' });
  });
});

describe('audio import and persistence (P3)', () => {
  it('detects formats by name, MIME and magic bytes', () => {
    expect(audioFormatOf('a.MP3')).toBe('mp3');
    expect(audioFormatOf('a', 'audio/wav')).toBe('wav');
    expect(audioFormatOf('a.oga')).toBe('ogg');
    expect(audioFormatOf('a.flac', 'audio/flac')).toBeNull();
    const riff = new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt ');
    expect(sniffAudio(riff)).toBe('wav');
    expect(sniffAudio(new TextEncoder().encode('OggS'))).toBe('ogg');
    expect(sniffAudio(new TextEncoder().encode('ID3'))).toBe('mp3');
    expect(sniffAudio(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('saves and reloads imported files and clips', async () => {
    const hash = await sha256Hex(new TextEncoder().encode('hello'));
    expect(hash).toHaveLength(64);
    const file = importedAudio({ hash, name: 'my/song?.mp3', format: 'mp3', bytes: 5, duration: 12.5 });
    expect(file.path).toBe(`assets/imported/${hash.slice(0, 16)}/my_song_.mp3`);
    const { docs, doc } = setup();
    docs.dispatch(addAudioClips, { clips: [createFileClip('m', file, 0)], imports: [file] });
    const reloaded = parseProject(serializeProject(doc()));
    expect(reloaded.imports?.[file.id]).toEqual(file);
    expect(reloaded.timeline.audio[0]).toMatchObject({ id: 'm', timeBase: 'output', fadeIn: 0.5, source: { type: 'file', assetId: file.id } });
    docs.dispatch(deleteAudioClips, { ids: ['m'] });
    expect(doc().imports).toBeUndefined();
  });

  it('loads the B14 audio placeholder shape as a file clip', () => {
    const d = createEmptyDocument('T', '2026-01-01T00:00:00.000Z');
    const raw = JSON.parse(serializeProject(d)) as { timeline: { audio: unknown[] } };
    raw.timeline.audio = [{ id: 'x', assetId: 'audio.abc', start: 1, length: 2, gain: 0.5, timeBase: 'output' }];
    const loaded = parseProject(JSON.stringify(raw));
    expect(loaded.timeline.audio[0]).toMatchObject({ id: 'x', source: { type: 'file', assetId: 'audio.abc' }, volume: 0.5, trimIn: 0 });
  });
});

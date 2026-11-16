import { describe, expect, it } from 'vitest';
import { addEntity } from '../document/commands/entities.ts';
import { setCharacterFartSound, setEventSounds } from '../document/commands/sounds.ts';
import { addEvents } from '../document/commands/timeline/events.ts';
import { deleteAudioClips } from '../document/commands/timeline/audio.ts';
import { createCharacter, createEmptyDocument } from '../document/factory.ts';
import { parseProject, serializeProject } from '../document/serialize.ts';
import { createDocStore } from '../document/store.ts';
import type { ImportedFile } from '../document/types.ts';
import { prankSound } from '../interaction/pranks/derivedEvents.ts';
import { defaultPrank } from '../interaction/pranks/model.ts';
import { createFartEvent } from '../particles/events.ts';
import { exportSoundLibrary, parseSoundLibraryFile } from '../persistence/soundLibrary.ts';
import { chainLayout, chainSeconds } from './chain.ts';
import { createSynthClip } from './clips.ts';
import { hashSamples, SAMPLE_RATE } from './dsp.ts';
import { editedDuration, processFile, ROOM_TAIL } from './effects.ts';
import { bundleFor, type MySound, pickFromGroup, resolveChoice, type SoundGroup } from './groups.ts';
import { renderSound, SOUND_PRESETS, type SynthSource, synthDuration, synthSource } from './presets.ts';
import { STARTER_GROUPS, STARTER_SOUNDS } from './starterSounds.ts';
import { cleanSynthParams, type SynthParams } from './synth.ts';
import { resample, speedAndPitch, wsola } from './timeStretch.ts';

/** P3 renders (seed 1 and 42) before SND1: old clips must sound exactly the same. */
const P3_HASHES: Record<string, string> = {
  'fart.short:1': '7f890457', 'fart.short:42': '8089fead', 'fart.long:1': 'dd71a640', 'fart.long:42': 'c47eb01a',
  'fart.squeaky:1': '6918e361', 'fart.squeaky:42': 'afd7667c', 'fart.rumble:1': '6e62c466', 'fart.rumble:42': 'e30e30d8',
  'fart.silent:1': '66acd543', 'fart.silent:42': 'e78fcc85', 'fart.cushion:1': 'b6a0593b', 'fart.cushion:42': 'bdba1322',
  'sfx.deflate:1': '4325ca01', 'sfx.deflate:42': '7b17ba22', 'sfx.glass:1': '57f18989', 'sfx.glass:42': 'b7627c21',
  'sfx.spray:1': '05b7cbb2', 'sfx.spray:42': '9d2c162c', 'voice.cough:1': 'c54f9f9b', 'voice.cough:42': 'f909b711',
  'voice.laugh:1': '0b4ec61c', 'voice.laugh:42': 'f05e01b5',
};

const short = (over: Partial<SynthParams>): SynthSource => {
  const s = synthSource('fart.short', 9);
  return { ...s, params: cleanSynthParams({ ...s.params, length: 0.4, ...over }) };
};

describe('SND1 synth controls', () => {
  it('renders every P3 preset exactly as before (neutral SND1 params)', () => {
    for (const preset of SOUND_PRESETS.filter((p) => !p.base && p.generator !== 'foley')) {
      for (const seed of [1, 42]) expect(hashSamples(renderSound(synthSource(preset.id, seed))), `${preset.id}:${seed}`).toBe(P3_HASHES[`${preset.id}:${seed}`]);
    }
  });

  it('every new control is deterministic and changes the sound', () => {
    const neutral = hashSamples(renderSound(short({})));
    const variants: Array<Partial<SynthParams>> = [
      { bendStart: 4, bendEnd: -6 }, { bendMid: -7 }, { speed: 1.5 }, { speed: 1.5, keepPitch: false }, { wobbleDepth: 0.8 },
      { wobbleRate: 0.9 }, { flapRate: 0.9 }, { attack: 0.8 }, { tail: 0.9 }, { muffle: 0.7 }, { room: 'bathroom' }, { room: 'hall', roomMix: 0.8 },
    ];
    for (const v of variants) {
      const a = hashSamples(renderSound(short(v)));
      expect(hashSamples(renderSound(short(v))), JSON.stringify(v)).toBe(a);
      expect(a, JSON.stringify(v)).not.toBe(neutral);
    }
  });

  it('drops neutral values, so a P3 clip keeps its cache key', () => {
    const p = cleanSynthParams({ ...synthSource('fart.long', 1).params, speed: 1, muffle: 0, room: 'none', roomMix: 0.4 });
    expect(p).toEqual(synthSource('fart.long', 1).params);
  });

  it('speed sets the length (with or without pitch follow); a room adds its tail', () => {
    for (const keepPitch of [undefined, false] as const) {
      const src = short({ length: 1, speed: 2, keepPitch });
      expect(renderSound(src).length).toBe(Math.round(0.5 * SAMPLE_RATE));
      expect(synthDuration(src)).toBeCloseTo(0.5, 6);
    }
    const slow = short({ length: 1, speed: 0.5 });
    expect(renderSound(slow).length).toBe(Math.round(2 * SAMPLE_RATE));
    const room = short({ length: 1, room: 'small' });
    expect(renderSound(room).length).toBe(Math.round(1 * SAMPLE_RATE) + Math.round(ROOM_TAIL.small * SAMPLE_RATE));
    expect(synthDuration(room)).toBeCloseTo(1 + ROOM_TAIL.small, 6);
  });

  it('chains parts back to back with their gaps', () => {
    const base = short({ length: 0.3 });
    const src: SynthSource = { ...base, chain: [{ params: cleanSynthParams({ ...base.params, length: 0.5 }), gap: 0.2 }, { params: cleanSynthParams({ ...base.params, length: 0.25 }), gap: 0.1 }] };
    const spans = chainLayout(src.params, src.chain, src.seed, (p) => p.length, () => 0);
    expect(spans.map((s) => s.start)).toEqual([0, 0.5, 1.1]);
    expect(chainSeconds(spans)).toBeCloseTo(1.35, 6);
    expect(synthDuration(src)).toBeCloseTo(1.35, 6);
    const samples = renderSound(src);
    expect(Math.abs(samples.length - Math.round(1.35 * SAMPLE_RATE))).toBeLessThanOrEqual(2);
    expect(hashSamples(renderSound(src))).toBe(hashSamples(samples));
    // The gap is silent.
    const gapStart = Math.round(0.32 * SAMPLE_RATE);
    let peak = 0;
    for (let i = gapStart; i < Math.round(0.48 * SAMPLE_RATE); i++) peak = Math.max(peak, Math.abs(samples[i]!));
    expect(peak).toBeLessThan(1e-6);
  });
});

describe('SND1 file edits and time stretch', () => {
  const tone = (seconds: number): Float32Array => {
    const out = new Float32Array(Math.round(seconds * SAMPLE_RATE));
    for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE);
    return out;
  };

  it('resamples and stretches to the expected lengths', () => {
    const x = tone(1);
    expect(resample(x, 2).length).toBe(SAMPLE_RATE / 2);
    expect(wsola(x, 1.5, SAMPLE_RATE).length).toBe(Math.round(SAMPLE_RATE * 1.5));
    expect(speedAndPitch(x, { speed: 2, keepPitch: true, semitones: 0, sampleRate: SAMPLE_RATE }).length).toBe(SAMPLE_RATE / 2);
    expect(speedAndPitch(x, { speed: 1, keepPitch: true, semitones: 5, sampleRate: SAMPLE_RATE }).length).toBe(SAMPLE_RATE);
    expect(speedAndPitch(x, { speed: 0.5, keepPitch: false, semitones: 0, sampleRate: SAMPLE_RATE }).length).toBe(SAMPLE_RATE * 2);
  });

  it('applies trim, speed (keep pitch), muffle, room and fades with a pure duration', () => {
    const edits = { trimStart: 0.25, trimEnd: 0.25, speed: 2, muffle: 0.5, room: 'small' as const, fadeIn: 0.05 };
    const [out] = processFile([tone(2)], SAMPLE_RATE, edits);
    expect(out!.length / SAMPLE_RATE).toBeCloseTo(editedDuration(2, edits), 2);
    expect(editedDuration(2, edits)).toBeCloseTo(0.75 + ROOM_TAIL.small, 6);
    expect(hashSamples(processFile([tone(2)], SAMPLE_RATE, edits)[0]!)).toBe(hashSamples(out!));
  });
});

describe('SND1 sound groups', () => {
  const group: SoundGroup = { id: 'group.t', name: 'T', items: [{ sound: 'fart.short', weight: 3 }, { sound: 'fart.long', weight: 1 }, { sound: 'fart.squeaky', weight: 0 }] };

  it('picks by seed, deterministic and weighted; weight 0 never', () => {
    const counts = new Map<string, number>();
    for (let seed = 0; seed < 2000; seed++) {
      const pick = pickFromGroup(group, seed)!;
      expect(pickFromGroup(group, seed)).toBe(pick);
      counts.set(pick, (counts.get(pick) ?? 0) + 1);
    }
    expect(counts.get('fart.squeaky')).toBeUndefined();
    expect((counts.get('fart.short') ?? 0) / 2000).toBeGreaterThan(0.65);
    expect((counts.get('fart.short') ?? 0) / 2000).toBeLessThan(0.85);
  });

  it('never repeats in a row on one character (when the group has more than one sound)', () => {
    let prev: string | undefined;
    for (let seed = 100; seed < 140; seed++) {
      const ref = resolveChoice({ kind: 'group', id: group.id }, { seed, fallback: 'fart.rumble', avoid: prev, lib: { groups: { [group.id]: group } } });
      expect(ref).not.toBe(prev);
      prev = ref;
    }
    const single: SoundGroup = { id: 'group.s', name: 'S', items: [{ sound: 'fart.long', weight: 1 }] };
    expect(pickFromGroup(single, 1, 'fart.long')).toBe('fart.long');
    expect(resolveChoice(undefined, { seed: 1, fallback: 'fart.rumble', lib: {} })).toBe('fart.rumble');
    expect(resolveChoice({ kind: 'group', id: 'missing' }, { seed: 1, fallback: 'fart.rumble', lib: {} })).toBe('fart.rumble');
  });

  it('starter groups only list known sounds; bundles copy groups and my sounds', () => {
    const known = new Set([...SOUND_PRESETS.map((p) => p.id), ...STARTER_SOUNDS.map((s) => s.id)]);
    for (const g of STARTER_GROUPS) for (const i of g.items) expect(known.has(i.sound), i.sound).toBe(true);
    // SND2: the starter sounds (cartoon variations) live in "Cartoon farts".
    const bundle = bundleFor([{ kind: 'group', id: 'group.cartoon' }], {});
    expect(bundle.groups.map((g) => g.id)).toEqual(['group.cartoon']);
    expect(bundle.sounds.map((s) => s.id)).toContain('starter.pop-tiny');
  });

  it('prank triggers pick from their group', () => {
    const prank = { ...defaultPrank('cushion', 3), soundGroup: 'group.cushion' };
    const clip = prankSound('x', 1, prank, 5);
    expect(clip?.soundId).toBe('fart2.cushion');
  });
});

describe('SND1 library file and documents', () => {
  const file: ImportedFile = { id: 'audio.0123456789abcdef', kind: 'audio', name: 'pop.wav', mime: 'audio/wav', path: 'assets/imported/0123456789abcdef/pop.wav', bytes: 4, duration: 1 };
  const mine: MySound = { id: 'mysound.a', name: 'Mine', source: short({ muffle: 0.3 }) };
  const withFile: MySound = { id: 'mysound.f', name: 'File', source: { type: 'file', assetId: file.id, edits: { speed: 1.5 } }, file };
  const group: SoundGroup = { id: 'group.g', name: 'G', items: [{ sound: 'mysound.a', weight: 2 }, { sound: 'fart.short', weight: 1 }] };

  it('exports and imports my sounds and groups (JSON, and a zip with files)', async () => {
    const json = await exportSoundLibrary({ sounds: [mine], groups: [group], files: [] }, async () => undefined);
    expect(json.mime).toBe('application/json');
    const back = parseSoundLibraryFile(json.bytes);
    expect(back.sounds).toEqual([mine]);
    expect(back.groups).toEqual([group]);
    const zip = await exportSoundLibrary({ sounds: [withFile], groups: [], files: [] }, async () => new Uint8Array([1, 2, 3, 4]));
    expect(zip.mime).toBe('application/zip');
    const unzipped = parseSoundLibraryFile(zip.bytes);
    expect(unzipped.sounds[0]?.file).toEqual(file);
    expect([...(unzipped.bytes.get(file.path) ?? [])]).toEqual([1, 2, 3, 4]);
    expect(() => parseSoundLibraryFile(new TextEncoder().encode('{"format":"nope"}'))).toThrow();
  });

  it('old documents load unchanged; sounds, groups and choices survive a save', () => {
    const plain = createEmptyDocument('T', '2026-01-01T00:00:00.000Z');
    const loaded = parseProject(serializeProject(plain));
    expect(loaded.sounds).toBeUndefined();
    expect(loaded.soundGroups).toBeUndefined();

    const docs = createDocStore(plain);
    docs.dispatch(addEntity, { entity: createCharacter('c', 'female', 'Woman') });
    const event = { ...createFartEvent('e1', 1, { seed: 5 }), sound: { kind: 'group' as const, id: group.id } };
    docs.dispatch(addEvents, { entries: [{ id: 'c', event, audio: { ...createSynthClip('s1', 'fart.short', 1, 5), soundId: 'fart.short' } }],
      bundle: { sounds: [mine, withFile], groups: [group], imports: [file] } });
    docs.dispatch(setCharacterFartSound, { ids: ['c'], choice: { kind: 'sound', id: 'mysound.a' } });
    docs.dispatch(setEventSounds, { entries: [{ ref: { id: 'c', eventId: 'e1' }, audio: { source: mine.source, soundId: mine.id } }] });
    const d = docs.store.getState().doc;
    const reloaded = parseProject(serializeProject(d));
    expect(reloaded.sounds?.['mysound.a']).toEqual(mine);
    expect(reloaded.sounds?.['mysound.f']?.source).toEqual(withFile.source);
    expect(reloaded.soundGroups?.[group.id]).toEqual(group);
    expect(reloaded.timeline.tracks.c?.events?.[0]?.sound).toEqual({ kind: 'group', id: group.id });
    expect(reloaded.timeline.audio[0]).toMatchObject({ soundId: 'mysound.a', source: mine.source });
    const character = reloaded.entities.c;
    expect(character?.kind === 'character' && character.fartSound).toEqual({ kind: 'sound', id: 'mysound.a' });
    // The file a my sound uses stays in the project when no clip uses it.
    docs.dispatch(deleteAudioClips, { ids: ['s1'] });
    expect(docs.store.getState().doc.imports?.[file.id]).toEqual(file);
  });
});

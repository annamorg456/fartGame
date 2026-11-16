// Follow-up #38: automatic voice clips, the ambience tiling and the speaker of a derived voice clip.
import { describe, expect, it } from 'vitest';
import type { RecordingInfo, RecordingLibrary } from '../audio/bases/catalog.ts';
import { ambienceClips, isNight, speakerOfClip, voiceClip, voiceClipId } from './voiceState.ts';

const rec = (id: string, category: string, seconds: number): RecordingInfo => ({
  id, file: `sounds/library/${category}/${id}.wav`, category: category as RecordingInfo['category'], tags: [category as RecordingInfo['category']],
  features: { duration: seconds, centroid: 0, noiseRatio: 0, onsetRate: 0, transients: 0, f0: 0, voiced: 0, lowRatio: 0, parts: 1 },
  sampleRate: 24000, frames: Math.round(seconds * 24000),
  source: { site: 'Freesound', id: 1, title: 't', author: 'a', url: 'https://freesound.org/s/1/', license: 'CC0-1.0' },
});

const lib: RecordingLibrary = { version: 1, recordings: [rec('sl1', 'giggle_f', 0.8), rec('sl2', 'disgust_f', 1.1), rec('sl3', 'amb_night', 16)] };

describe('automatic voices', () => {
  const cue = { key: 'sm~e~max~v0', characterId: 'max', kind: 'gag' as const, t: 3, seed: 5, volume: 0.8 };

  it('makes a recorded clip of the sex (a woman who gags says ugh) at the cue, keyed by speaker', () => {
    const placed = voiceClip({ ...cue, characterId: 'rose' }, 'female', lib, 1)!;
    expect(placed.category).toBe('disgust_f');
    expect(placed.clip).toMatchObject({ start: 3, volume: 0.8, timeBase: 'scene', soundId: 'lib.disgust_f' });
    expect(speakerOfClip(placed.clip.id)).toBe('rose');
    expect(speakerOfClip('derived:foley:x')).toBeNull();
    expect(voiceClipId(cue)).toBe('derived:voice:max:sm~e~max~v0');
  });

  it('plays nothing for a kind the library has nothing of', () => {
    expect(voiceClip(cue, 'male', lib, 1)).toBeNull();
  });

  it('tiles an ambience loop over the video with crossfades, trimming the last tile at the end', () => {
    const clips = ambienceClips('amb_night', lib, 40, 1, 23);
    expect(clips.map((c) => c.start)).toEqual([0, 14, 28]);
    expect(clips.every((c) => c.timeBase === 'output')).toBe(true);
    expect(clips[2]!.trimOut).toBeCloseTo(28 + 16 - 40, 6);
    expect(clips[1]!.fadeIn).toBe(2);
    expect(ambienceClips('amb_day', lib, 40, 1, 23)).toEqual([]);
  });

  it('reads night from the lighting preset', () => {
    expect(isNight({ lighting: { presetId: 'night' } as never })).toBe(true);
    expect(isNight({ lighting: { presetId: 'day' } as never })).toBe(false);
  });
});

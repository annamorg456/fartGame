// Follow-up #38: the recorded sound library's pure parts: categories and sex fallbacks, voice cues per smell reaction
// and fart style, recorded foley picks, and the base category check.
import { describe, expect, it } from 'vitest';
import type { SmellPlan } from '../../animation/reactions/smellBlocks.ts';
import type { SmellAction, SmellRung } from '../../animation/reactions/ladder.ts';
import { cleanBase } from '../bases/types.ts';
import { pickRecording, type RecordingInfo, type RecordingLibrary } from '../bases/catalog.ts';
import { recordedFoleyCategory, recordedFoleySource } from '../foley/library.ts';
import type { FoleyEvent } from '../foley/extract.ts';
import { isLibraryCategory, LIBRARY_CATEGORIES, libraryPresetId, voiceCategory } from './catalog.ts';
import { MOUTH_OPEN, performanceVoiceCues, smellVoiceCues } from './reactionVoices.ts';
import { soundPreset, synthDuration } from '../presets.ts';

function plan(action: SmellAction, o: Partial<SmellPlan> & { rung?: SmellRung; intensity?: number } = {}): SmellPlan {
  return {
    eventId: 'ev1', characterId: 'max', sourceId: 'sophia', arrival: 4.8, start: 5, exposed: 2, family: 'stand', posture: null, safe: false,
    seated: false, extras: [], seed: 1234,
    ...o,
    pick: { action, rung: o.rung ?? 'wrinkle', level: 2, intensity: o.intensity ?? 0.8, personality: 'sensitive', latency: 0.2 },
  };
}

const rec = (id: string, category: string, seconds = 1): RecordingInfo => ({
  id, file: `sounds/library/${category}/${id}.wav`, category: category as RecordingInfo['category'], tags: [category as RecordingInfo['category']],
  features: { duration: seconds, centroid: 0, noiseRatio: 0, onsetRate: 0, transients: 0, f0: 0, voiced: 0, lowRatio: 0, parts: 1 },
  sampleRate: 24000, frames: Math.round(seconds * 24000),
  source: { site: 'Freesound', id: 1, title: 't', author: 'a', url: 'https://freesound.org/s/1/', license: 'CC0-1.0' },
});

describe('sound library categories (follow-up #38)', () => {
  it('has unique ids, one preset each, and keeps them out of the fart categories', () => {
    const ids = LIBRARY_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of LIBRARY_CATEGORIES) {
      expect(soundPreset(libraryPresetId(c.id))?.generator).toBe('sample');
      expect(isLibraryCategory(c.id)).toBe(true);
    }
    expect(isLibraryCategory('short')).toBe(false);
  });

  it('maps a voice kind to the sex, the unsexed sniff, and falls back when a sex has none', () => {
    expect(voiceCategory('giggle', 'female')).toBe('giggle_f');
    expect(voiceCategory('cough', 'male')).toBe('cough_m');
    expect(voiceCategory('sniff', 'female')).toBe('sniff');
    // No woman's gag is recorded: she says "ugh" instead; a man's giggle is a chuckle.
    expect(voiceCategory('gag', 'female')).toBe('disgust_f');
    expect(voiceCategory('giggle', 'male')).toBe('chuckle_m');
    expect(voiceCategory('mmm', 'female')).toBe('hmm_f');
    // With an availability check, an empty category falls through.
    expect(voiceCategory('cough', 'female', (c) => c !== 'cough_f')).toBeNull();
  });

  it('keeps library categories on recording bases (and still defaults unknown ones to a fart category)', () => {
    expect(cleanBase({ kind: 'recording', category: 'giggle_f' })).toMatchObject({ kind: 'recording', category: 'giggle_f' });
    expect(cleanBase({ kind: 'recording', category: 'nope' })).toMatchObject({ kind: 'recording', category: 'short' });
  });

  it('never lets a fart category pick a library recording', () => {
    const lib: RecordingLibrary = { version: 1, recordings: [rec('sl1', 'giggle_f'), rec('fs2', 'short')] };
    for (let seed = 0; seed < 20; seed++) expect(pickRecording(lib, 'short', seed)?.id).toBe('fs2');
    expect(pickRecording(lib, 'giggle_f', 3)?.id).toBe('sl1');
  });
});

describe('voice cues of smell reactions', () => {
  it('sniffs on notice, says ugh on a wrinkle, gags, coughs and gasps when the held breath runs out', () => {
    expect(smellVoiceCues(plan('notice', { intensity: 0.5 })).map((c) => c.kind)).toEqual(['sniff']);
    expect(smellVoiceCues(plan('wrinkle')).map((c) => c.kind)).toEqual(['sniff', 'disgust']);
    expect(smellVoiceCues(plan('gag')).map((c) => [c.kind, c.t])).toEqual([['gag', 5.2]]);
    expect(smellVoiceCues(plan('cough'))[0]?.kind).toBe('cough');
    // Hold: as long as the exposure + 0.8 s (2.2–5.5 s); the gasp lands just before its end.
    expect(smellVoiceCues(plan('hold', { exposed: 3 })).map((c) => [c.kind, c.t])).toEqual([['gasp', 5 + 3.8 - 0.25]]);
    expect(smellVoiceCues(plan('faint')).map((c) => c.kind)).toEqual(['gasp', 'sigh']);
  });

  it('ends a sniff check by its strength and laughs when amused', () => {
    expect(smellVoiceCues(plan('investigate', { rung: 'notice', intensity: 0.6 })).map((c) => c.kind)).toEqual(['sniff', 'sniff', 'hmm']);
    expect(smellVoiceCues(plan('investigate', { rung: 'gag' })).map((c) => c.kind)).toEqual(['sniff', 'sniff', 'cough']);
    expect(smellVoiceCues(plan('laugh', { intensity: 0.9 }))[0]?.kind).toBe('laugh');
  });

  it('keys cues by event, character and part, deterministically', () => {
    const a = smellVoiceCues(plan('wrinkle'));
    expect(a.map((c) => c.key)).toEqual(['sm~ev1~max~v0', 'sm~ev1~max~v1']);
    expect(smellVoiceCues(plan('wrinkle'))).toEqual(a);
  });
});

describe('voice cues of fart performances', () => {
  const at = (style: Parameters<typeof performanceVoiceCues>[0]['style'], seed: number) =>
    performanceVoiceCues({ eventId: 'f1', characterId: 'sophia', style, t: 10, start: 9.6, phases: [0.4, 0.5, 0.4, 2, 0.5], seed });

  it('giggles, sighs or gasps by style, sometimes stays quiet, and is seeded', () => {
    const kinds = new Set<string>();
    let quiet = 0;
    for (let seed = 0; seed < 200; seed++) {
      const cues = at('proud', seed);
      if (!cues.length) quiet++;
      for (const c of cues) kinds.add(c.kind);
      expect(at('proud', seed)).toEqual(cues);
    }
    expect([...kinds].sort()).toEqual(['chuckle', 'giggle']);
    expect(quiet).toBeGreaterThan(10);
    for (let seed = 0; seed < 50; seed++) for (const c of at('relieved', seed)) expect(c.kind).toBe('sigh');
  });

  it('gasps right at the fart and giggles once the gas is out', () => {
    for (let seed = 0; seed < 100; seed++) {
      for (const c of at('surprised', seed)) expect(c.t).toBeCloseTo(c.kind === 'gasp' ? 10.1 : 9.6 + 0.4 + 0.5 + 0.35, 6);
    }
  });

  it('opens the mouth for laughs and gags but not for sniffs, hums or sleep', () => {
    expect(MOUTH_OPEN.laugh).toBeGreaterThan(MOUTH_OPEN.giggle!);
    expect(MOUTH_OPEN.sniff).toBeUndefined();
    expect(MOUTH_OPEN.mmm).toBeUndefined();
    expect(MOUTH_OPEN.snore).toBeUndefined();
  });
});

describe('recorded foley', () => {
  const step = (o: Partial<FoleyEvent>): FoleyEvent => ({ id: 'e', entityId: 'a', kind: 'step', t: 1, position: [0, 0, 0], size: 0.8, seed: 7, ...o });

  it('picks wood, barefoot, carpet or tiptoe steps, bed creaks and rustles; the rest stays procedural', () => {
    expect(recordedFoleyCategory(step({ surface: 'wood', shod: true }))).toBe('step_wood');
    expect(recordedFoleyCategory(step({ surface: 'tiles', shod: false }))).toBe('step_barefoot');
    expect(recordedFoleyCategory(step({ surface: 'rug' }))).toBe('step_carpet');
    expect(recordedFoleyCategory(step({ surface: 'wood', size: 0.36 }))).toBe('tiptoe');
    expect(recordedFoleyCategory(step({ surface: 'bed' }))).toBeNull();
    expect(recordedFoleyCategory({ kind: 'squeak', size: 1 })).toBe('bed_creak');
    expect(recordedFoleyCategory({ kind: 'blanket', size: 1 })).toBe('blanket');
    expect(recordedFoleyCategory({ kind: 'thud', size: 1 })).toBeNull();
  });

  it('uses a recording only when the library has the category, with its length stored', () => {
    expect(recordedFoleySource(step({ surface: 'wood' }), null)).toBeNull();
    const lib: RecordingLibrary = { version: 1, recordings: [rec('sl9-1', 'step_wood', 0.42)] };
    const source = recordedFoleySource(step({ surface: 'wood' }), lib)!;
    expect(source.preset).toBe('lib.step_wood');
    expect(source.base).toMatchObject({ kind: 'recording', recordingId: 'sl9-1', duration: 0.42 });
    expect(synthDuration(source)).toBeCloseTo(0.42, 3);
  });
});

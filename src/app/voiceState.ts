// Automatic voices and room ambience in the mix (follow-up #38). Voices: every smell reaction (QR7) and every woman's
// fart performance (QR6) becomes voice cues (audio/library/reactionVoices.ts), each a recorded take of the
// character's sex (sniff, "ugh", gag, cough, gasp, giggle, sigh …) played at the character's nose; the mouth opens
// with the takes that open it (voiceTalkLines). Ambience: the room under every scene, a quiet room tone plus night
// crickets or day birds outside (by the lighting preset), as recorded loops tiled with crossfades over the video.
// Both are transient clips like QR10's foley (`mixClips`), cached per document, registry and loaded library, and
// follow the Foley section's volumes ("Reaction voices", "Room ambience"; 0 % turns them off).
import type { AudioClip } from '../animation/timeline/model.ts';
import { type RecordingLibrary, recordingsIn, recordingSeconds } from '../audio/bases/catalog.ts';
import { currentLibrary } from '../audio/bases/library.ts';
import { resolveFoley } from '../audio/foley/settings.ts';
import { type LibraryCategory, libraryCategory, libraryPresetId, type VoiceKind, voiceCategory } from '../audio/library/catalog.ts';
import { MOUTH_OPEN, performanceVoiceCues, smellVoiceCues, type VoiceCue } from '../audio/library/reactionVoices.ts';
import { synthSource } from '../audio/presets.ts';
import { outputDuration, timeMapOf } from '../cameras/timeRemap.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { performancesOf } from '../viewport/fartPerformance/performancesOf.ts';
import { smellState } from '../viewport/smellReactions/smellReactionsOf.ts';
import { useAssets } from './assets.ts';

export const VOICE_CLIP_PREFIX = 'derived:voice:';
export const AMBIENCE_CLIP_PREFIX = 'derived:amb:';

/** The derived clip id of a voice cue: the speaker, then the cue's key. */
export const voiceClipId = (cue: Pick<VoiceCue, 'characterId' | 'key'>): string => `${VOICE_CLIP_PREFIX}${cue.characterId}:${cue.key}`;
/** The speaking character of a derived voice clip id (null for other clips). */
export const speakerOfClip = (clipId: string): Id | null =>
  clipId.startsWith(VOICE_CLIP_PREFIX) ? clipId.slice(VOICE_CLIP_PREFIX.length).split(':')[0] || null : null;

export interface PlacedVoice {
  cue: VoiceCue;
  category: LibraryCategory;
  clip: AudioClip;
}

export interface VoiceState {
  voices: PlacedVoice[];
  ambience: AudioClip[];
  clips: AudioClip[];
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Every voice cue of the document: smell reactions, then fart performances (in character order). */
export function voiceCues(raw: SceneDoc): VoiceCue[] {
  const out: VoiceCue[] = [];
  for (const e of smellState(raw).events) for (const plan of e.plans) out.push(...smellVoiceCues(plan));
  for (const id of raw.order) {
    for (const p of performancesOf(raw, id)) {
      out.push(...performanceVoiceCues({
        eventId: p.event.id, characterId: id, style: p.plan.body.style, t: p.plan.t, start: p.plan.start, phases: p.plan.body.phases,
        seed: p.event.seed,
      }));
    }
  }
  return out.sort((a, b) => a.t - b.t || a.key.localeCompare(b.key));
}

const hasTakes = (lib: RecordingLibrary | null) => (c: LibraryCategory): boolean => !!lib && recordingsIn(lib, c).length > 0;

/** The recorded clip of a cue for a sex (null when the library has nothing of that kind for it). */
export function voiceClip(cue: VoiceCue, sex: 'female' | 'male', lib: RecordingLibrary | null, volume = 1): PlacedVoice | null {
  const category = voiceCategory(cue.kind, sex, lib ? hasTakes(lib) : null);
  if (!category) return null;
  const presetId = libraryPresetId(category);
  const source = synthSource(presetId, cue.seed);
  const v = Math.min(2, cue.volume * volume);
  if (v <= 1e-3) return null;
  return {
    cue, category,
    clip: { id: voiceClipId(cue), source, start: cue.t, trimIn: 0, trimOut: 0, volume: r3(v), fadeIn: 0, fadeOut: 0.04, timeBase: 'scene', soundId: presetId },
  };
}

/** Night outside when the lighting preset says so (night, evening, dusk, dark), else day. */
export const isNight = (raw: Pick<SceneDoc, 'lighting'>): boolean => /night|evening|dusk|dark/i.test(raw.lighting.presetId ?? '');

/** Seconds of crossfade between two tiles of an ambience loop. */
const AMB_FADE = 2;

/**
 * An ambience loop tiled over the video (output time, so slow motion never pitches it): each tile starts `fade`
 * seconds before the previous one ends and the two crossfade.
 */
export function ambienceClips(category: LibraryCategory, lib: RecordingLibrary | null, videoSeconds: number, volume: number, seed: number): AudioClip[] {
  const takes = lib ? recordingsIn(lib, category) : [];
  if (!takes.length || volume <= 1e-3 || videoSeconds <= 0) return [];
  const presetId = libraryPresetId(category);
  const out: AudioClip[] = [];
  for (let start = 0, n = 0; start < videoSeconds - 0.05 && n < 400; n++) {
    const source = synthSource(presetId, seed + 31 * n);
    const info = takes.find((r) => source.base?.kind === 'recording' && r.id === source.base.recordingId) ?? takes[0]!;
    const length = recordingSeconds(info);
    if (length <= AMB_FADE * 2) break;
    const last = start + length >= videoSeconds;
    out.push({
      id: `${AMBIENCE_CLIP_PREFIX}${category}:${n}`, source, start: r3(start), trimIn: 0, trimOut: last ? r3(Math.max(0, start + length - videoSeconds)) : 0,
      volume: r3(Math.min(2, volume)), fadeIn: n === 0 ? 0.6 : AMB_FADE, fadeOut: last ? 1 : AMB_FADE, timeBase: 'output', soundId: presetId,
    });
    start += length - AMB_FADE;
  }
  return out;
}

let cache: { doc: SceneDoc; registry: unknown; library: RecordingLibrary | null; state: VoiceState } | null = null;

/** The automatic voices and the room ambience of a document (cached). */
export function voiceState(raw: SceneDoc): VoiceState {
  const settings = resolveFoley(raw.foley);
  const registry = useAssets.getState().registry;
  const library = currentLibrary();
  if (cache && cache.doc === raw && cache.registry === registry && cache.library === library) return cache.state;
  const voices: PlacedVoice[] = [];
  if (settings.volumes.voices > 1e-3) {
    for (const cue of voiceCues(raw)) {
      const e = raw.entities[cue.characterId];
      if (e?.kind !== 'character' || e.visible === false) continue;
      const placed = voiceClip(cue, e.source.sex, library, settings.volumes.voices);
      if (placed) voices.push(placed);
    }
  }
  const ambience: AudioClip[] = [];
  if (raw.room && settings.volumes.ambience > 1e-3) {
    const seconds = outputDuration(timeMapOf(raw.timeline), raw.timeline.duration);
    const outside: LibraryCategory = isNight(raw) ? 'amb_night' : 'amb_day';
    for (const [category, seed] of [['amb_room', 11], [outside, 23]] as const) {
      ambience.push(...ambienceClips(category, library, seconds, settings.volumes.ambience, seed));
    }
  }
  const state: VoiceState = { voices, ambience, clips: [...voices.map((v) => v.clip), ...ambience] };
  cache = { doc: raw, registry, library, state };
  return state;
}

/** How far a voice kind opens the mouth (0 = closed: sniffs, hums, sleep breathing). */
export const mouthOpenFor = (kind: VoiceKind): number => MOUTH_OPEN[kind] ?? 0;

/** Category → the voice kind it plays (for mouth movement of clips placed by hand). */
export function kindOfCategory(category: string): VoiceKind | null {
  const def = libraryCategory(category);
  if (def?.kind !== 'voice') return null;
  return category.replace(/_[fm]$/, '') as VoiceKind;
}

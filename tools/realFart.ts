// Follow-up #47 (asked for in chat): one realistic fart recording for the prank-box and face-sit pranks instead of the
// seeded picks from the recording categories (some were overused prank sounds, one the sound of a meme): Freesound
// "big-realpoot101" (fs558128, CC0, a 1.5 s natural fart). Each fart varies only a little: the pitch by up to ±0.05
// (seeded) and by its kind, cut to its length (trimmed; stretched by at most 25 % for the deadly ones), very quiet when
// silent. Builders turn it on with `realFarts` (PrankBuilder), so the other templates keep their sounds.
// Follow-up #58: `realFarts = 'varied'` (the full films) picks, per fart, one of several natural recordings of its kind
// (seeded), all CC0 Freesound recordings of real farts from the SND2 library: no cushions, toys, "fake", slime,
// reverb (the meme), effects or bathroom ones; ids from public/assets/sounds/farts/library.json. Follow-up #60 ("there
// are still bad fart sounds"): the squeaky one and the 5.7 s long one leave the pools, and none is slowed down.
import type { AudioClip } from '../src/animation/timeline/model.ts';
import { createSynthClip } from '../src/audio/clips.ts';

/** The recording and its length (s). */
export const REAL_FART = { recordingId: 'fs558128', seconds: 1.48 } as const;

export interface Recording { id: string; seconds: number }
/**
 * Follow-up #58: natural recordings by kind (the library's ids and lengths). Short: "small-realpoots" (Jixolros, the
 * same author as fs558128), "Short, definite fart", "Squeaky Fart", "2 part fart"'s short half; normal: fs558128,
 * "Fart (real)", "wet fart", "small fart", "Gassy Fart"; long: fs558128, "Loud Fart Farting Human Sounds", "Wet Fart",
 * "Gassy Fart" (the second), "2 part fart"; deadly: "Real Very Loud Fart", "Loud Fart Farting Human Sounds", "Long Fart
 * Farting" (cut to 3.2 s), "Wet Fart".
 */
const POOLS: Record<FartFeel, readonly Recording[]> = {
  short: [
    { id: 'fs556505-1', seconds: 0.43 }, { id: 'fs556505-2', seconds: 0.32 }, { id: 'fs249583', seconds: 0.214 },
    { id: 'fs640804-2', seconds: 0.4 },
  ],
  normal: [
    { id: 'fs558128', seconds: 1.48 }, { id: 'fs465486', seconds: 1.54 }, { id: 'fs555418', seconds: 1.1 },
    { id: 'fs380627', seconds: 1.37 }, { id: 'fs130331-1', seconds: 1.76 },
  ],
  long: [
    { id: 'fs558128', seconds: 1.48 }, { id: 'fs383776', seconds: 1.8 }, { id: 'fs685269', seconds: 1.91 },
    { id: 'fs130331-2', seconds: 1.74 }, { id: 'fs640804-1', seconds: 1.55 },
  ],
  deadly: [
    { id: 'fs672206', seconds: 1.64 }, { id: 'fs383776', seconds: 1.8 }, { id: 'fs685269', seconds: 1.91 },
  ],
  silent: [{ id: 'fs556505-1', seconds: 0.43 }, { id: 'fs555418', seconds: 1.1 }, { id: 'fs558128', seconds: 1.48 }],
};
/** Seconds kept of a varied recording (from its start). */
const VARIED_KEEP: Record<FartFeel, number> = { short: 0.45, normal: 1.2, long: 6, deadly: 3.2, silent: 0.9 };

/** The recording a fart uses: the single one, or (varied) one of its kind's pool picked by the seed. */
export function fartRecording(seed: number, feel: FartFeel, varied: boolean): Recording {
  if (!varied) return { id: REAL_FART.recordingId, seconds: REAL_FART.seconds };
  const pool = POOLS[feel];
  return pool[(Math.abs(Math.floor(seed)) * 40503 + 7) % pool.length]!;
}

export type FartFeel = 'short' | 'normal' | 'long' | 'deadly' | 'silent';

/** The kind of fart from its particle preset, the sound the template asked for and the shape's duration. */
export function fartFeel(presetId: string, sound: string | null | undefined, duration?: number): FartFeel {
  if (presetId === 'silent-deadly' || sound === 'fart2.silent') return 'silent';
  if (presetId === 'big-cloud') return 'deadly';
  const d = duration ?? (sound === 'fart2.long' || sound === 'fart2.multi' ? 1.8 : sound === 'fart2.short' || sound === 'fart2.squeaky' ? 0.45 : 0.9);
  return d <= 0.55 ? 'short' : d >= 1.6 ? 'long' : 'normal';
}

const SHIFT: Record<FartFeel, number> = { short: 0.03, normal: 0, long: -0.02, deadly: -0.05, silent: 0.02 };
/** Seconds of the recording kept (from its start). */
const KEEP: Record<FartFeel, number> = { short: 0.45, normal: 0.9, long: REAL_FART.seconds, deadly: REAL_FART.seconds, silent: 0.9 };
const SPEED: Record<FartFeel, number> = { short: 1, normal: 1, long: 0.88, deadly: 0.8, silent: 1 };
const VOLUME: Record<FartFeel, number> = { short: 0.85, normal: 0.9, long: 0.95, deadly: 1, silent: 0.12 };

/** The fart's sound clip, linked to its event (`eventId`), at `t` (`varied`: one of its kind's natural recordings). */
export function realFartClip(id: string, t: number, eventId: string, seed: number, feel: FartFeel, varied = false): AudioClip {
  const clip = createSynthClip(id, 'fart2.long', t, seed, eventId);
  if (clip.source.type !== 'synth') return clip;
  const jitter = (((Math.abs(Math.floor(seed)) * 2654435761) % 1000) / 1000 - 0.5) * 0.1;
  const rec = fartRecording(seed, feel, varied);
  const keep = varied ? Math.min(rec.seconds, VARIED_KEEP[feel]) : KEEP[feel];
  clip.source.base = {
    kind: 'recording', recordingId: rec.id, duration: rec.seconds,
    ...(keep < rec.seconds ? { trimEnd: Math.round((rec.seconds - keep) * 1000) / 1000 } : {}),
  };
  // Follow-up #60: a varied recording plays at its own speed (slowed down it sounded fake). Follow-up #61 ("there are
  // still meme sounds"): and at its own pitch: any shift sent it through the time stretch (renderSampleBase), whose
  // warble on a short noisy recording sounded fake; the variety comes from the different recordings.
  const pitch = varied ? 0.5 : Math.round((0.5 + jitter + SHIFT[feel]) * 1000) / 1000;
  clip.source.params = { ...clip.source.params, pitch, speed: varied ? 1 : SPEED[feel], volume: VOLUME[feel] };
  return { ...clip, soundId: 'fart2.long', fadeOut: 0.06 };
}

/**
 * Follow-up #64 ("in ALL of the animations, the fart sounds need to be the deep one, and variants of that"): the deep
 * recordings of the SND2 library (tagged deep, or low and dark: fundamental 40 to 140 Hz, centroid under 900 Hz), no
 * bubbly ones (wet, flappy or multi-part, or titled so) and none of the cushions: the pool of the black-screen clips the
 * user approved (Desktop fSounds). Short ones for short and silent farts and for the extra farts of a run; the rest
 * for normal, long and deadly ones. The two loudest play quieter.
 */
export const DEEP_SHORT: readonly Recording[] = [
  { id: 'fs97975-1', seconds: 0.33 }, { id: 'fs117606-1', seconds: 0.27 }, { id: 'fs556505-1', seconds: 0.43 },
  { id: 'fs556505-2', seconds: 0.32 }, { id: 'fs556506-1', seconds: 0.31 }, { id: 'fs712063', seconds: 0.383 },
  { id: 'fs721355', seconds: 0.476 }, { id: 'fs186025', seconds: 0.57 },
];
export const DEEP_LONG: readonly Recording[] = [
  { id: 'fs346144', seconds: 0.85 }, { id: 'fs558128', seconds: 1.48 }, { id: 'fs518701-3', seconds: 1.12 },
  { id: 'fs829139', seconds: 1.28 }, { id: 'fs672206', seconds: 1.64 }, { id: 'fs186025', seconds: 0.57 },
];
const DEEP_GAIN: Readonly<Record<string, number>> = { fs672206: 0.7, fs712063: 0.75 };

/** A deep recording as a fart's sound clip at `t`, linked to `eventId`, at its own speed and pitch (`volume` 0..1). */
export function deepFartClip(id: string, t: number, eventId: string, seed: number, rec: Recording, volume: number): AudioClip {
  const clip = createSynthClip(id, 'fart2.long', t, seed, eventId);
  if (clip.source.type !== 'synth') return clip;
  clip.source.base = { kind: 'recording', recordingId: rec.id, duration: rec.seconds };
  const gain = Math.round(volume * (DEEP_GAIN[rec.id] ?? 1) * 1000) / 1000;
  clip.source.params = { ...clip.source.params, pitch: 0.5, speed: 1, volume: gain };
  return { ...clip, soundId: 'fart2.long', fadeOut: 0.06 };
}

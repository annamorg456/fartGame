// The recorded sound library (follow-up #38): voices (reactions, sleep, laughter), foley (steps, doors, creaks,
// rustles) and room ambiences, from Freesound CC0 recordings built by the `sound-library` pipeline stage into
// public/assets/sounds/library/. Shared by the pipeline (categories, processing kinds) and the app (presets, picks by
// voice kind and sex). The recordings join the fart library's RecordingStore, so the SND2 `recording` base plays
// them; fart categories never pick them (they carry library categories only). Pure.

export type LibrarySoundKind = 'voice' | 'foley' | 'ambience';
export type VoiceSex = 'female' | 'male';

export interface LibraryCategoryDef {
  id: string;
  label: string;
  kind: LibrarySoundKind;
  /** Voices recorded by one sex (absent = either: sniffs, foley, ambience). */
  sex?: VoiceSex;
  /** Preset volume (the render peaks at 0.9 × volume, so this sets the relative loudness of the categories). */
  volume: number;
  /** A seamless loop (sleep breathing, ambiences): long scenes repeat it with crossfades. */
  loop?: boolean;
}

type Def<I extends string> = LibraryCategoryDef & { id: I };
const v = <I extends string>(id: I, label: string, volume: number, sex?: VoiceSex, loop?: boolean): Def<I> =>
  ({ id, label, kind: 'voice', volume, ...(sex ? { sex } : {}), ...(loop ? { loop } : {}) });
const f = <I extends string>(id: I, label: string, volume: number): Def<I> => ({ id, label, kind: 'foley', volume });
const a = <I extends string>(id: I, label: string, volume: number): Def<I> => ({ id, label, kind: 'ambience', volume, loop: true });

export const LIBRARY_CATEGORIES = [
  v('giggle_f', 'Giggle (woman)', 0.55, 'female'),
  v('chuckle_f', 'Chuckle (woman)', 0.5, 'female'),
  v('laugh_f', 'Laugh (woman)', 0.7, 'female'),
  v('chuckle_m', 'Chuckle (man)', 0.5, 'male'),
  v('laugh_m', 'Laugh (man)', 0.7, 'male'),
  v('sniff', 'Sniff', 0.45),
  v('mmm_m', 'Mmm, enjoying it (man)', 0.55, 'male'),
  v('hmm_f', 'Hmm (woman)', 0.45, 'female'),
  v('hmm_m', 'Hmm (man)', 0.45, 'male'),
  v('sigh_f', 'Sigh (woman)', 0.45, 'female'),
  v('sigh_m', 'Sigh (man)', 0.45, 'male'),
  v('gasp_f', 'Gasp (woman)', 0.55, 'female'),
  v('gasp_m', 'Gasp (man)', 0.55, 'male'),
  v('yawn_f', 'Yawn (woman)', 0.5, 'female'),
  v('yawn_m', 'Yawn (man)', 0.5, 'male'),
  v('snore_f', 'Sleep breathing (woman)', 0.22, 'female', true),
  v('snore_m', 'Sleep breathing (man)', 0.28, 'male', true),
  v('cough_f', 'Cough (woman)', 0.65, 'female'),
  v('cough_m', 'Cough (man)', 0.7, 'male'),
  v('gag_m', 'Gag (man)', 0.7, 'male'),
  v('disgust_f', 'Ugh / ew (woman)', 0.6, 'female'),
  v('disgust_m', 'Ugh / ew (man)', 0.6, 'male'),
  f('step_wood', 'Steps on wood (shoes)', 0.35),
  f('step_barefoot', 'Steps barefoot', 0.3),
  f('step_carpet', 'Steps on carpet', 0.25),
  f('tiptoe', 'Tiptoe', 0.2),
  f('floor_creak', 'Floor creak', 0.35),
  f('door_open', 'Door opens', 0.6),
  f('door_close', 'Door closes', 0.65),
  f('door_creak', 'Door creaks', 0.5),
  f('knock', 'Knock on the door', 0.6),
  f('bed_creak', 'Bed creak', 0.4),
  f('blanket', 'Blanket rustle', 0.35),
  f('light_switch', 'Light switch', 0.5),
  a('amb_night', 'Night outside (crickets)', 0.16),
  a('amb_clock', 'Clock ticking', 0.12),
  a('amb_room', 'Quiet room', 0.1),
  a('amb_day', 'Day outside (birds)', 0.14),
] as const satisfies readonly LibraryCategoryDef[];

export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number]['id'];

const BY_ID: ReadonlyMap<string, LibraryCategoryDef> = new Map(LIBRARY_CATEGORIES.map((c) => [c.id, c]));

export const libraryCategory = (id: string): LibraryCategoryDef | undefined => BY_ID.get(id);
export const isLibraryCategory = (value: unknown): value is LibraryCategory => typeof value === 'string' && BY_ID.has(value);

/** The sound preset of a library category (generator `sample`, presets.ts). */
export const libraryPresetId = (category: LibraryCategory): string => `lib.${category}`;

/** What a character's voice does; `voiceCategory` maps it to a category of the right sex. */
export type VoiceKind = 'giggle' | 'chuckle' | 'laugh' | 'sniff' | 'mmm' | 'hmm' | 'sigh' | 'gasp' | 'yawn' | 'snore' | 'cough' | 'gag' | 'disgust';

/** When a sex has no recordings of a kind, the closest kind it has. */
const FALLBACK: Partial<Record<VoiceKind, VoiceKind>> = {
  giggle: 'chuckle', chuckle: 'laugh', gag: 'disgust', mmm: 'hmm', disgust: 'sigh', yawn: 'sigh',
};

/**
 * The library category of a voice kind for a sex: `<kind>_<f|m>`, else the unsexed `<kind>` (sniffs), else the
 * kind's fallback chain. `has` says whether a category has recordings (null = assume every listed one does).
 */
export function voiceCategory(kind: VoiceKind, sex: VoiceSex, has: ((c: LibraryCategory) => boolean) | null = null): LibraryCategory | null {
  const seen = new Set<VoiceKind>();
  for (let k: VoiceKind | undefined = kind; k && !seen.has(k); k = FALLBACK[k]) {
    seen.add(k);
    for (const id of [`${k}_${sex === 'female' ? 'f' : 'm'}`, k]) {
      if (isLibraryCategory(id) && (!has || has(id))) return id;
    }
  }
  return null;
}

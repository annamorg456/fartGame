// The clip library (SPEC §7.1, §30.3): manifest entries of type 'clip', with one animation-only GLB per sex.
// Plain data, no three.js: used by the Pose tab, the pose runtime and the document defaults.
import type { AssetEntry, ClipInfo } from '../../assets/manifest.ts';

export type ClipKind = ClipInfo['kind'];
export type Sex = 'female' | 'male';

export interface ClipEntry {
  id: string;
  name: string;
  thumbnail: string | null;
  info: ClipInfo;
  entry: AssetEntry;
}

/** Default clip of a character (idle breathing), and the clip used when an id is unknown. */
export const DEFAULT_CLIP_ID = 'clip.idle_breathing';
/** Finger overlay for props held by clips that do not close the hand (SPEC §7.4). */
export const GRIP_CLIP_ID = 'clip.hand_grip';

export interface ClipSource {
  list?(): readonly AssetEntry[];
  get(id: string): AssetEntry | undefined;
}

/** Every library clip sorted by grid order (overlays excluded unless asked; ANQ1 variants never: characters pick them). */
export function clipEntries(entries: readonly AssetEntry[], withOverlays = false): ClipEntry[] {
  return entries
    .filter((e): e is AssetEntry & { clip: ClipInfo } => e.type === 'clip' && !!e.clip && !e.clip.variantOf
      && (withOverlays || e.clip.kind !== 'overlay'))
    .map((e) => ({ id: e.id, name: e.name, thumbnail: e.thumbnail, info: e.clip, entry: e }))
    .sort((a, b) => a.info.order - b.info.order);
}

/** Pose tab filters: Poses, Loops, One-shots. */
export type ClipFilter = 'pose' | 'loop' | 'oneshot';
export const CLIP_FILTERS: ReadonlyArray<{ value: ClipFilter; label: string }> = [
  { value: 'pose', label: 'Poses' },
  { value: 'loop', label: 'Loops' },
  { value: 'oneshot', label: 'One-shots' },
];

export const filterClips = (clips: readonly ClipEntry[], filter: ClipFilter): ClipEntry[] => clips.filter((c) => c.info.kind === filter);

/** True when the clip has a GLB for this sex. */
export const clipHasSex = (entry: AssetEntry, sex: Sex): boolean => typeof entry.files[sex] === 'string';

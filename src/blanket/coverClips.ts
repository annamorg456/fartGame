// Under-the-covers clips (SPEC §38.1, §38.3, BL3): the authored clips of characters lying (or kneeling) under a
// blanket. Clips where the hands move the blanket carry blanket tracks (as bed actions do, §28.7): a block of such a clip
// linked to the blanket (`ClipBlock.linked = { blanketId, side }`) drives the blanket's side lift on the character's
// side and the cover while it plays. The yank and the foot-end gag also open the blanket (a release, §38.2) at their
// `release` time. Pair clips are authored together (A lies on the +X side of B). Pure data.
import type { BedAction, BedKey, BedSide } from './bedActions.ts';

export type CoverFamily = 'lay-back' | 'lay-side' | 'lay-front' | 'kneel';

export interface CoverClip {
  /** Library id without the `clip.` prefix. */
  id: string;
  label: string;
  family: CoverFamily;
  loop: boolean;
  /** Clip length (s); the manifest wins when it is loaded. */
  duration: number;
  /** Blanket tracks relative to the block start ('start' = the blanket's value before it). */
  blanketTracks?: { sideLift?: readonly BedKey[]; cover?: readonly BedKey[] };
  /** Clip seconds where the blanket opens (§38.2 release): the yank, the foot-end gag. */
  release?: { t: number; cause: 'yank' | 'foot' };
  /** Pair clips: the partner's clip id (A lies on the +X side, B on the −X side). */
  pair?: { role: 'a' | 'b'; partner: string };
  /** In the "Fill the bed" and right-click lists. */
  group: 'solo' | 'pair' | 'pose' | 'foot';
}

const S = 'start' as const;

export const COVER_CLIPS: readonly CoverClip[] = [
  { id: 'cov_sleep_fidget', label: 'Sleep fidget', family: 'lay-back', loop: true, duration: 6, group: 'solo' },
  { id: 'cov_snore', label: 'Exaggerated snoring', family: 'lay-back', loop: true, duration: 4, group: 'solo' },
  { id: 'cov_side_sleep', label: 'Sleep on the side (fidget)', family: 'lay-side', loop: true, duration: 6, group: 'solo' },
  // BLQ3 (§44.3): no side-lift tracks on toss and turn or roll over: on the cloth the turning body lifts the duvet
  // itself, and the keyed lift pinned that side's hem and pulled the whole duvet off the sleeper on the other side.
  { id: 'cov_toss_turn', label: 'Toss and turn', family: 'lay-back', loop: false, duration: 4, group: 'solo' },
  { id: 'cov_roll_over', label: 'Roll over (back to front)', family: 'lay-back', loop: false, duration: 3, group: 'solo' },
  { id: 'cov_leg_kicks', label: 'Restless leg kicks', family: 'lay-back', loop: true, duration: 3, group: 'solo' },
  { id: 'cov_squirm', label: 'Squirm', family: 'lay-back', loop: true, duration: 3, group: 'solo' },
  { id: 'cov_hide_peek', label: 'Pull the blanket over the head, peek out', family: 'lay-back', loop: false, duration: 5, group: 'solo',
    // The hands pull it over the head (1.25 = past the pillows), then lower it to the eyes and back down.
    blanketTracks: { cover: [{ t: 0, value: S }, { t: 0.4, value: S }, { t: 1.1, value: 1.25, easing: 'easeOut' }, { t: 2.6, value: 1.25 },
      { t: 3.1, value: 1.08 }, { t: 4.2, value: 1.08 }, { t: 4.9, value: S }] } },
  { id: 'cov_sit_up', label: 'Sit up suddenly, flop back', family: 'lay-back', loop: false, duration: 3, group: 'solo',
    blanketTracks: { cover: [{ t: 0, value: S }, { t: 0.3, value: S }, { t: 0.6, value: 0.75 }, { t: 2.2, value: 0.75 }, { t: 2.9, value: S }] } },
  { id: 'cov_crawl_in', label: 'Crawl in from the foot', family: 'kneel', loop: false, duration: 6, group: 'foot' },
  { id: 'cov_yank', label: 'Sniff, recoil, yank the blanket off', family: 'lay-back', loop: false, duration: 3.5, group: 'solo',
    blanketTracks: { cover: [{ t: 0, value: S }, { t: 1.9, value: S }, { t: 2.25, value: 0, easing: 'easeOut' }],
      sideLift: [{ t: 0, value: S }, { t: 1.9, value: S }, { t: 2.2, value: 0.6, easing: 'easeOut' }, { t: 3.2, value: 0 }] },
    release: { t: 2.05, cause: 'yank' } },
  { id: 'cov_pair_shove_a', label: 'Shove the neighbour (pusher)', family: 'lay-back', loop: false, duration: 3.5, group: 'pair',
    pair: { role: 'a', partner: 'cov_pair_shove_b' } },
  { id: 'cov_pair_shove_b', label: 'Shove the neighbour (shoved)', family: 'lay-back', loop: false, duration: 3.5, group: 'pair',
    pair: { role: 'b', partner: 'cov_pair_shove_a' } },
  { id: 'cov_pair_fight_a', label: 'Pillow and tickle fight (left)', family: 'lay-back', loop: true, duration: 3, group: 'pair',
    pair: { role: 'a', partner: 'cov_pair_fight_b' } },
  { id: 'cov_pair_fight_b', label: 'Pillow and tickle fight (right)', family: 'lay-back', loop: true, duration: 3, group: 'pair',
    pair: { role: 'b', partner: 'cov_pair_fight_a' } },
  { id: 'cov_pair_bolt_a', label: 'Both bolt upright (left)', family: 'lay-back', loop: false, duration: 2.5, group: 'pair',
    pair: { role: 'a', partner: 'cov_pair_bolt_b' }, blanketTracks: { cover: [{ t: 0, value: S }, { t: 0.2, value: S }, { t: 0.45, value: 0.7 }] } },
  { id: 'cov_pair_bolt_b', label: 'Both bolt upright (right)', family: 'lay-back', loop: false, duration: 2.5, group: 'pair',
    pair: { role: 'b', partner: 'cov_pair_bolt_a' } },
  { id: 'cov_prone_feet_up', label: 'On the stomach, feet up (apart)', family: 'lay-front', loop: true, duration: 4, group: 'pose' },
  { id: 'cov_prone_ankles_crossed', label: 'On the stomach, feet up (ankles crossed)', family: 'lay-front', loop: true, duration: 4, group: 'pose' },
  { id: 'cov_prone_feet_swing', label: 'On the stomach, feet swinging', family: 'lay-front', loop: true, duration: 2.4, group: 'pose' },
  { id: 'cov_kneel_foot_search', label: 'Kneel at the foot, searching under the covers', family: 'kneel', loop: true, duration: 4, group: 'foot',
    release: { t: 0, cause: 'foot' } },
  { id: 'cov_kneel_foot_gag', label: 'Kneel at the foot: the fart gag', family: 'kneel', loop: false, duration: 4, group: 'foot',
    // BLQ3: the cloud vents at the foot as she recoils (the hips lift the hem), not the instant it hits her face.
    release: { t: 0.7, cause: 'foot' } },
];

const BY_ID = new Map(COVER_CLIPS.map((c) => [`clip.${c.id}`, c]));

/** The cover clip of a library clip id (`clip.cov_*`). */
export const coverClip = (clipId: string): CoverClip | undefined => BY_ID.get(clipId);

/** The bed anchor the kneel-at-the-foot clips play on (§38.3). */
export const KNEEL_FOOT_ANCHOR = 'kneel_foot';

const actions = new Map<string, BedAction>();
const NO_WINDOW = [-2, -1, -1, 0] as const;

/**
 * A cover clip with blanket tracks as a bed action of kind 'cover', so the bed overlay drives the blanket with it
 * (bedOverlay.ts); it never changes the character's attachment. Null for clips without tracks.
 */
export function coverAction(clipId: string, side: BedSide, duration?: number): BedAction | null {
  const clip = coverClip(clipId);
  if (!clip?.blanketTracks) return null;
  const length = duration ?? clip.duration;
  const key = `${clipId}|${side}|${length}`;
  const known = actions.get(key);
  if (known) return known;
  const action: BedAction = {
    id: `cover_${clip.id}_${side}`, kind: 'cover', side, ending: null, label: clip.label, clipId, anchor: side === 'l' ? 'get_in_l' : 'get_in_r',
    duration: length, blanketTracks: { sideLift: clip.blanketTracks.sideLift ?? [], cover: clip.blanketTracks.cover ?? [] },
    after: { clipId, yaw: 0 }, adapt: { feet: NO_WINDOW, pelvis: NO_WINDOW, pillow: NO_WINDOW },
  };
  actions.set(key, action);
  return action;
}

/** Cover clips offered for a pose family (the right-click "Under the covers" list). */
export const coverClipsFor = (family: CoverFamily | null): CoverClip[] =>
  COVER_CLIPS.filter((c) => family === null || c.family === family);

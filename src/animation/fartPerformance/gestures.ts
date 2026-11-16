// QR6 (SPEC §43.6), follow-up #44: the Upper-row gestures of a fart performance, chosen for the body's pose family (and
// seated, the seat), never a standing gesture forced onto another posture. On top of these tables a gesture plays
// only when its clip claims the family's posture (`compatibleBases`; the box crouch claims none, see familyPosture).
// Where a family has no gesture the base pose keeps the arms: seated and kneeling hands stay on the thighs (the Fit's
// lap arms), lying and crouched arms where they rest; the body (cheek lift, smug chest, look back, …) still performs.
//   Action (per style):
//     proud      standing: hands on hips. Seated and kneeling: none, the chest-out cheek lift / hip shift with the
//                hands kept on the thighs (hands on hips folded the seated torso 28-47° forward and put the hands
//                5-10 cm into the thighs: a seated waist sits at thigh height). A seated "hands on the knees, elbows
//                out" clip (PERF_CLIPS.sitProud) takes over once installed.
//     strained   fists standing, seated and kneeling (sit_couch + fists: torso within 1.5° of the base); none crouched
//                in a box (no room: the fists met the walls and the lid hole).
//     surprised  standing and kneeling: hands to the backside. Seated: both hands pressed on the seat beside the hips
//                when the seat leaves room for them (HANDS_ON_SEAT_MIN_ROOM), else none (on a 0.42 m box lid or a
//                stool the hands pressed on air past the edges); on someone's lap or shoulders there is no seat.
//     blame      the point upright (stand, sit, kneel); lying and crouched bodies only turn (a lying point went
//                through the floor).
//   Aftermath:
//     fan        fan behind standing and kneeling; seated the hand cannot get behind the backside (it went into the
//                seat with the elbow bent 48° backward): the waft's forward fan instead.
//     waft       standing, seated, kneeling.
//     smug       crossed arms standing, seated, kneeling (sit_couch: torso +0.2°, kneel +2.6°); lying and crouched
//                bodies keep the smug chest only (crossed arms went 23-35° off the lying trunk, through the floor).
//     whistle    hands behind the back standing and kneeling, played once (not looped) so the clip's own way out
//                (the hands back past the buttocks to the hips' sides) lands where the block blends out.
// Contact gestures (behind the back, on the backside, the fan behind) play at full weight or not at all: a partial
// weight slerps the clasp or the palms halfway between the base's arms and the contact, into the glutes, pelvis or
// back (a whistle at weight 0.8 put a hand 7 cm into the spine). One-shots with an authored way out (`exit`) blend out
// only once the hands are out of the contact; a short beat plays them a little faster, a too short one skips them.
// Pure data and functions.
import type { Posture } from '../../assets/manifest.ts';
import type { Aftermath, FartStyle, PoseFamily } from './styles.ts';

/** Gesture clips (manifest ids). */
export const PERF_CLIPS = {
  handsOnHips: 'clip.hands_on_hips',
  fists: 'clip.fart_strain_fists',
  handsBackside: 'clip.fart_hands_backside',
  handsSeat: 'clip.fart_sit_hands_seat',
  /** Seated proud: hands on the knees, elbows out, chest up (planned pose; skipped until it is installed). */
  sitProud: 'clip.fart_sit_proud',
  point: 'clip.point',
  fan: 'clip.fart_fan_behind',
  waft: 'clip.fart_waft',
  crossArms: 'clip.idle_cross_arms',
  handsBehind: 'clip.fart_hands_behind',
} as const;

export interface Gesture {
  clipId: string;
  /** Seconds into the clip at the block start. */
  offset?: number;
  /** Longest block (s; one-shots: their own length). */
  max?: number;
  loop: boolean;
  /**
   * One-shots with an authored way out: the clip second the hands are out of the contact again (beside the hips).
   * The block's blend-out starts no earlier (exitTiming), so it blends from there to the base's arms.
   */
  exit?: number;
  /** A contact gesture: played at full weight, or skipped when the performance is too small for it. */
  full?: boolean;
}

/**
 * Clip seconds the authored way out ends (config/poses/fart): hands_behind leaves the clasp at 1.8, passes behind
 * the buttocks at 2.0 and is beside the hips from 2.2 (a blend-out from 2.09 on idle_breathing still swept a hand 5 cm
 * into the glute); fan_behind's hand is back out by the hip at 2.15 (it plays to its end, its last 0.25 s).
 */
export const GESTURE_EXIT = { handsBehind: 2.2, fan: 2.15 } as const;

/** Smallest gesture weight a contact gesture plays at (then at weight 1); below it the performance skips it. */
export const FULL_GESTURE_MIN = 0.5;
/** Clip seconds past `exit` the blend-out starts at (covers the ±8 % one-shot time warp of the variation). */
export const EXIT_MARGIN = 0.1;
/** Fastest a one-shot is played to reach its way out within a short block, and the shortest blend-out it gets. */
export const MAX_EXIT_SPEED = 1.6;
export const MIN_EXIT_BLEND = 0.3;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export interface ExitTiming {
  /** Block length (s; at most the time left, and the clip's own rest at this speed). */
  length: number;
  speed: number;
  blendOut: number;
}

/**
 * The length, speed and blend-out of a one-shot block with an authored way out, so its blend-out starts once the
 * clip is past `exit` (+ EXIT_MARGIN), or runs over the clip's own last part (played to its end, a clip's end is its
 * way out): speed 1 when the time left is long enough, else faster (up to MAX_EXIT_SPEED; then again with the
 * blend-out shortened to MIN_EXIT_BLEND). Null when even that cannot reach the way out: the gesture is skipped, since
 * blending out of a held contact sweeps the hands through the body. `rate` is the character's posture rate for
 * one-shots (polish/posture.ts: 0.85–0.92 on slow postures), which the runtime plays the clip at on top of the block
 * speed: the clip seconds are planned at speed × rate (at speed alone a tired body blended out 0.25 s before its exit).
 */
export function exitTiming(avail: number, exit: number, blendOut: number, offset = 0, own: number | null = null, rate = 1): ExitTiming | null {
  const run = own !== null && own > offset ? own - offset : Infinity;
  const k = rate > 1e-3 ? rate : 1;
  for (const out of [blendOut, Math.min(blendOut, MIN_EXIT_BLEND)]) {
    for (let speed = 1; speed <= MAX_EXIT_SPEED + 1e-9; speed = r3(speed + 0.02)) {
      const clipRate = speed * k;
      const length = Math.min(avail, run / clipRate);
      if (length - out <= 0) continue;
      const need = Math.min(exit + EXIT_MARGIN - offset, run - out * clipRate);
      if ((length - out) * clipRate >= need - 1e-6) return { length: r3(length), speed, blendOut: out };
    }
  }
  return null;
}

/** The weight a gesture plays at for the performance's gesture weight (null: skipped). */
export function gestureBlockWeight(g: Pick<Gesture, 'full'>, weight: number): number | null {
  if (weight <= 0.02) return null;
  if (g.full) return weight >= FULL_GESTURE_MIN ? 1 : null;
  return weight;
}

/** Whether a gesture clip suits a pose family (the planner's caller reads the clip's compatible bases). */
export type GestureSuits = (clipId: string, family: PoseFamily) => boolean;

/**
 * Seat room (m, the seat anchor's occupancy radius) from which both hands pressed on the seat beside the hips land on
 * it: chairs, toilets and couches (0.22+) do, stools and the hollow box lids (0.18-0.2) do not.
 */
export const HANDS_ON_SEAT_MIN_ROOM = 0.21;

/** True when the hands can be pressed on the seat beside the hips (unknown room: assumed wide enough). */
export const seatTakesHands = (room: number | null | undefined): boolean => room == null || room >= HANDS_ON_SEAT_MIN_ROOM;

/**
 * The posture a gesture clip must claim (its `compatibleBases`) to play in a pose family; null for the crouch inside a
 * box, which claims 'kneel' in the library but has no room for a kneeling body's gestures.
 */
export function familyPosture(family: PoseFamily): Posture | null {
  return family === 'box' ? null : family;
}

/** A clip's compatible bases as a `suits` test (unknown clip: it suits; box: nothing suits). */
export function suitsFromBases(basesOf: (clipId: string) => readonly string[] | null | undefined): GestureSuits {
  return (clipId, family) => {
    const posture = familyPosture(family);
    if (!posture) return false;
    const bases = basesOf(clipId);
    return !bases || bases.includes(posture);
  };
}

const UPRIGHT: ReadonlySet<PoseFamily> = new Set(['stand', 'sit', 'kneel']);

/** The gesture of the action (Upper row), by style, pose family and (seated) the seat's room beside the hips. */
export function actionGesture(style: FartStyle, family: PoseFamily, seatRoom?: number | null): Gesture | null {
  switch (style) {
    case 'proud':
      if (family === 'stand') return { clipId: PERF_CLIPS.handsOnHips, loop: true };
      return family === 'sit' ? { clipId: PERF_CLIPS.sitProud, loop: true } : null;
    case 'strained': return UPRIGHT.has(family) ? { clipId: PERF_CLIPS.fists, loop: true } : null;
    case 'surprised':
      if (family === 'sit') return seatTakesHands(seatRoom) ? { clipId: PERF_CLIPS.handsSeat, loop: true } : null;
      return family === 'stand' || family === 'kneel' ? { clipId: PERF_CLIPS.handsBackside, loop: true, full: true } : null;
    case 'blame': return UPRIGHT.has(family) ? { clipId: PERF_CLIPS.point, offset: 0.3, max: 1.6, loop: false } : null;
    default: return null;
  }
}

/** The gesture of the aftermath beat (Upper row). */
export function afterGesture(after: Aftermath, family: PoseFamily, crossArms: string): Gesture | null {
  switch (after) {
    case 'fan':
      if (family === 'sit') return { clipId: PERF_CLIPS.waft, loop: false };
      return family === 'stand' || family === 'kneel' ? { clipId: PERF_CLIPS.fan, loop: false, exit: GESTURE_EXIT.fan, full: true } : null;
    case 'waft': return UPRIGHT.has(family) ? { clipId: PERF_CLIPS.waft, loop: false } : null;
    case 'smug': return UPRIGHT.has(family) ? { clipId: crossArms, loop: true } : null;
    case 'whistle':
      // Not looped: a loop block starts at a seeded random phase, so the clip's way out would land anywhere.
      return family === 'stand' || family === 'kneel' ? { clipId: PERF_CLIPS.handsBehind, loop: false, exit: GESTURE_EXIT.handsBehind, full: true } : null;
  }
}

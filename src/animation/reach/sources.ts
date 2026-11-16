// Runtime reach inputs (follow-up #44, SPEC §48): the clips posing a character's arms this frame (the pose
// controller's `armSources`: each with its contact tracks, clip time and share of each arm) turned into weighted
// track samples per hand, how settled a palm is in its clip, how firmly a hand holds the face, and the weight of a
// correction. Pure (no scene access; the landmark names come from landmarks.ts).
import { isFaceLandmark } from './landmarks.ts';
import { type HandReachInfo, type HandReachTrack, type ReachSex, type ReachSide, trackAt, type TrackAt } from './track.ts';

/** One clip posing the arms this frame (PoseController.armSources). */
export interface ArmSource {
  /** The clip played (the character's variant), for reports. */
  clipId: string;
  /** Its manifest contact tracks (the played clip's own). */
  handReach?: HandReachInfo | undefined;
  /** Seconds into the clip. */
  time: number;
  /** How much of each arm the clip poses (0–1): an upper clip the arms it overrides, a base clip the rest. */
  arms: Readonly<Record<ReachSide, number>>;
}

/** A track sample weighted by the clip's share of the arm. */
export interface Contribution {
  clipId: string;
  track: HandReachTrack;
  at: TrackAt;
  /** Track weight × arm share. */
  weight: number;
}

/** Corrections below `from` (m) are left alone, from `to` on applied in full (smoothstep between): no jitter at rest. */
export const REACH_DEAD = { from: 0.005, to: 0.015 };
/**
 * The palm within `from` (m at the authored height) of where the clip's arm puts it (its shoulder offset) is settled in
 * the clip: it goes to the contact goal (arm proportions, polish and life included). Past `to` it is on its way (a block
 * blending in or out, an inertial transition's decaying offset, a dip through the base) and only takes the drift (the
 * goal against where the clip's arm would put it), so a transition keeps its path.
 */
export const REACH_SETTLE = { from: 0.06, to: 0.15 };
/** A correction past `from` (m at the authored height) fades out by `to`: a track that does not fit what plays. */
export const REACH_FAR = { from: 0.25, to: 0.4 };

const smoothstep = (a: number, b: number, x: number): number => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** The weighted track samples of one hand at this frame (empty: the hand is free). */
export function sideContributions(sources: readonly ArmSource[] | undefined, sex: ReachSex, side: ReachSide): Contribution[] {
  const out: Contribution[] = [];
  for (const source of sources ?? []) {
    const share = Math.min(1, Math.max(0, source.arms[side]));
    if (share <= 1e-4) continue;
    const track = source.handReach?.[sex]?.[side];
    const at = trackAt(track, source.time);
    if (track && at) out.push({ clipId: source.clipId, track, at, weight: at.w * share });
  }
  return out;
}

/** The combined weight of a hand's contributions (never past 1). */
export const totalWeight = (contributions: readonly Contribution[]): number => Math.min(1, contributions.reduce((s, c) => s + c.weight, 0));

/**
 * How firmly a hand holds the face this frame (0–1): the larger hand's weight of the contributions whose tracks touch a
 * face landmark. The look-at turns the head less by it (PoseController), so the contact can follow the face.
 */
export function faceHold(sources: readonly ArmSource[] | undefined, sex: ReachSex): number {
  let hold = 0;
  for (const side of ['l', 'r'] as const) {
    const face = sideContributions(sources, sex, side).filter((c) => c.track.to.some(isFaceLandmark));
    hold = Math.max(hold, totalWeight(face));
  }
  return hold;
}

/** True when one of the contributions follows the other hand's palm (that hand is corrected first). */
export function followsOtherHand(contributions: readonly Contribution[], side: ReachSide): boolean {
  const other = `hand_${side === 'l' ? 'r' : 'l'}`;
  return contributions.some((c) => c.track.to.includes(other));
}

/** How settled the palm is in its clip (1: to the contact goal, 0: drift only) from its distance (m) to where the clip's arm puts it. */
export function settled(armError: number, scale = 1): number {
  return 1 - smoothstep(REACH_SETTLE.from * scale, REACH_SETTLE.to * scale, armError);
}

/**
 * A body landmark's frame turned from its authored turn against the chest by up to `from` (rad) keeps the contact; by
 * `to` the hand is let go (the other palm, a limb turned far from the clip's).
 */
export const TURN_FADE = { from: (18 * Math.PI) / 180, to: (35 * Math.PI) / 180 };
/**
 * A face landmark turned from its authored turn (a base's head, the clip's own nods, a head the look-at swung round)
 * keeps the contact: the hand turns with the face (HAND_SPIN at most) and goes to the turned goal. Only a face turned
 * past what an arm follows lets the hand go (`from` … `to`, rad).
 */
export const FACE_TURN_FADE = { from: (60 * Math.PI) / 180, to: (85 * Math.PI) / 180 };
/** The most a hand turns (rad) to follow a turned face. */
export const HAND_SPIN = (35 * Math.PI) / 180;

/** The share of the correction a body landmark frame's turn (rad) leaves (TURN_FADE). */
export function turnFade(angle: number): number {
  return 1 - smoothstep(TURN_FADE.from, TURN_FADE.to, angle);
}

/** The share of the correction a face landmark frame's turn (rad) leaves (FACE_TURN_FADE). */
export function faceTurnFade(angle: number): number {
  return 1 - smoothstep(FACE_TURN_FADE.from, FACE_TURN_FADE.to, angle);
}

/**
 * How much of a correction (m) to apply: the combined track weight, faded in over REACH_DEAD and out over REACH_FAR
 * (× `scale`, the body's height scale). Continuous in the correction, so the hand never jumps.
 */
export function correctionWeight(error: number, total: number, scale = 1): number {
  if (!(error > REACH_DEAD.from) || total <= 0) return 0;
  const near = smoothstep(REACH_DEAD.from, REACH_DEAD.to, error);
  const far = 1 - smoothstep(REACH_FAR.from * scale, REACH_FAR.to * scale, error);
  return Math.min(1, total) * near * far;
}

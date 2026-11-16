// Motion blur (SPEC §27, R1). High: every output frame averages S sub-samples spread over the shutter (180° = half
// the frame interval) with sub-pixel jitter, so motion blur and anti-aliasing come from the same renders. Draft and
// Standard render one sample per frame; a fast camera turn (whip pan, whip transition) gets a directional blur
// instead: the streak is the screen distance the view turned during the shutter. Pure, unit-tested in video.test.ts.
import { Quaternion, Vector3 } from 'three';
import type { TimeMap } from '../cameras/timeRemap.ts';
import { type FrameSample, frameSamples } from './frameTimes.ts';
import type { QualityPreset } from './quality.ts';
import { samplesPerFrame } from './quality.ts';

/** Shutter as a fraction of the frame interval (180° shutter). */
export const SHUTTER = 0.5;

/** The sub-samples of output frame τ for a quality: shutter-spread with motion blur, else jittered AA samples at τ. */
export function videoFrameSamples(map: TimeMap, duration: number, tau: number, fps: number, preset: QualityPreset,
  width: number, height: number, shutter = SHUTTER): FrameSample[] {
  const samples = samplesPerFrame(preset, width, height);
  return frameSamples(map, duration, tau, fps, samples, preset.motionBlurSamples > 0 ? shutter : 0);
}

/** Frame deltas (output seconds) of successive steps: the first is `fromPrevious`, then the gaps between samples. */
export function stepDeltas(samples: readonly FrameSample[], fromPrevious: number): number[] {
  return samples.map((s, i) => (i === 0 ? Math.max(0, fromPrevious) : Math.max(0, s.outTime - (samples[i - 1]?.outTime ?? s.outTime))));
}

export interface Streak {
  /** Unit direction in UV space (x right, y up). */
  direction: [number, number];
  /** Streak length in UV units (0 = no blur). */
  strength: number;
}

export const NO_STREAK: Streak = { direction: [1, 0], strength: 0 };
/** Streaks shorter than this (fraction of the frame) are dropped: ordinary pans stay crisp. */
export const STREAK_MIN = 0.012;
/** Longest streak (fraction of the frame). */
export const STREAK_MAX = 0.2;
/** A turn larger than this between two frames is a cut, not a pan (no blur). */
export const CUT_ANGLE = (50 * Math.PI) / 180;

const qa = new Quaternion();
const qb = new Quaternion();
const forward = new Vector3();

/**
 * The view's turn between two frames as screen-space yaw and pitch (radians, in the previous view's frame): yaw > 0
 * turns left, pitch > 0 looks up.
 */
export function viewTurn(prev: readonly [number, number, number, number], next: readonly [number, number, number, number]): { yaw: number; pitch: number } {
  qa.set(prev[0], prev[1], prev[2], prev[3]).normalize().invert();
  qb.set(next[0], next[1], next[2], next[3]).normalize();
  forward.set(0, 0, -1).applyQuaternion(qa.multiply(qb));
  return { yaw: Math.atan2(-forward.x, -forward.z), pitch: Math.atan2(forward.y, Math.hypot(forward.x, forward.z)) };
}

/**
 * The directional blur of a turn between two frames: the screen distance (UV) the view moved, times the shutter.
 * `vFovDeg` is the view's vertical field of view, `aspect` its width / height. Cuts and slow turns give no streak.
 */
export function rotationStreak(turn: { yaw: number; pitch: number }, vFovDeg: number, aspect: number, shutter = SHUTTER): Streak {
  if (Math.hypot(turn.yaw, turn.pitch) > CUT_ANGLE) return NO_STREAK;
  const vFov = (Math.max(1, vFovDeg) * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.05, aspect));
  const dx = (turn.yaw / hFov) * shutter;
  const dy = (turn.pitch / vFov) * shutter;
  const length = Math.hypot(dx, dy);
  if (length < STREAK_MIN) return NO_STREAK;
  return { direction: [dx / length, dy / length], strength: Math.min(STREAK_MAX, length) };
}

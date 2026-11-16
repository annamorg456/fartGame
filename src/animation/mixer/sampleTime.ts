// The clip time of a timeline sample for one character (PoseController): QR2's speed-matched walk blocks play at their
// matched time (no variation); ANQ1's seeded variation shifts loop phases and warps loops and upper/head one-shots.
import { type MotionVariation, variedLoopTime, warps, warpTime } from '../clips/variation.ts';
import type { ClipInfo } from '../../assets/manifest.ts';
import type { LayerSample } from '../timeline/crossfade.ts';

export function characterSampleTime(
  s: LayerSample, matched: number | null | undefined, clip: { duration: number; info: ClipInfo | null } | undefined, variation: MotionVariation,
): LayerSample {
  if (matched !== null && matched !== undefined) {
    const d = clip?.duration ?? 0;
    return { ...s, localTime: d > 0 ? ((matched % d) + d) % d : matched };
  }
  if (!clip || !variation.seed) return s;
  const d = clip.duration;
  if (s.loop) return { ...s, localTime: variedLoopTime(s.localTime, d, variation) };
  return warps(clip.info) ? { ...s, localTime: warpTime(s.localTime, d, variation.warp, false) } : s;
}

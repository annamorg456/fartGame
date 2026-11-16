// Clip time as a pure function of the scene clock (SPEC §7.4): deterministic, so offline rendering and the editor
// agree. Speed scales the clock, the start offset shifts it. Poses and loops wrap; one-shots play once and, in the
// editor (no timeline block), repeat after a short hold so they stay visible.

export const ONESHOT_HOLD = 1.5;

/**
 * ANIME1 (SPEC §46.1): what drives a character between scene times. 'scene': every pose is a pure function of t (a
 * Pose-tab clip swap shows the new clip at once); 'live': the editor's swap crossfades advance on the frame delta.
 */
export type CharacterClock = 'live' | 'scene';
export const SPEED_RANGE = [0.25, 2] as const;

export interface ClipTiming {
  kind: 'pose' | 'loop' | 'oneshot' | 'overlay';
  duration: number;
}

/** Seconds into the clip for scene time `t`. */
export function clipTime(timing: ClipTiming, t: number, speed: number, offset: number): number {
  const d = Math.max(timing.duration, 1e-3);
  const local = offset + t * speed;
  if (timing.kind === 'oneshot') {
    const cycle = d + ONESHOT_HOLD;
    const u = ((local % cycle) + cycle) % cycle;
    return Math.min(u, d);
  }
  return ((local % d) + d) % d;
}

export const clampSpeed = (speed: number): number =>
  Number.isFinite(speed) ? Math.min(SPEED_RANGE[1], Math.max(SPEED_RANGE[0], speed)) : 1;

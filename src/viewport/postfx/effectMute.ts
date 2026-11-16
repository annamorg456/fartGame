// Muted post effects (PERF5, SPEC §45.5): the interaction tier skips bloom and depth of field without unmounting
// them (an unmount rebuilds the effect pass and recompiles its shader). A muted effect's update() does nothing (no
// luminance, mip-blur, CoC or bokeh passes) and its blend opacity is 0, so the pass outputs its input unchanged.
// Unmuting restores the instance's own update and opacity. Applied every frame from the profile (PostFx.tsx), so an
// effect the composer recreated is covered on its first frame. No React.
import type { Effect } from 'postprocessing';

interface Saved {
  /** The instance's own update property (undefined: the prototype's). */
  update: Effect['update'] | undefined;
  opacity: number;
}

const muted = new WeakMap<Effect, Saved>();

function skipUpdate(): void {
  // PERF5: muted (interaction tier).
}

/** Mutes or unmutes one effect instance (idempotent). */
export function muteEffect(effect: Effect, mute: boolean): void {
  const saved = muted.get(effect);
  if (mute && !saved) {
    const own = Object.prototype.hasOwnProperty.call(effect, 'update') ? effect.update : undefined;
    muted.set(effect, { update: own, opacity: effect.blendMode.opacity.value as number });
    effect.update = skipUpdate;
    effect.blendMode.opacity.value = 0;
  } else if (!mute && saved) {
    muted.delete(effect);
    if (saved.update) effect.update = saved.update;
    else delete (effect as { update?: unknown }).update;
    effect.blendMode.opacity.value = saved.opacity;
  }
}

/** True while the effect is muted (render probes). */
export function isEffectMuted(effect: Effect): boolean {
  return muted.has(effect) || effect.update === skipUpdate;
}

/** The effects muted through this module right now (probes: none in a render). */
const tracked = new Set<Effect>();

/** Mutes through the tracker (so the render probe can find and repair every muted instance). */
export function setEffectMuted(effect: Effect | null | undefined, mute: boolean): void {
  if (!effect) return;
  muteEffect(effect, mute);
  if (mute) tracked.add(effect);
  else tracked.delete(effect);
}

export const mutedEffects = {
  /** Muted effects still alive (unmounted ones are dropped when found disposed or unmuted). */
  count(): number {
    let n = 0;
    for (const effect of tracked) if (isEffectMuted(effect)) n++;
    return n;
  },
  /** Unmutes everything (probe repair). */
  restoreAll(): void {
    for (const effect of [...tracked]) setEffectMuted(effect, false);
  },
};

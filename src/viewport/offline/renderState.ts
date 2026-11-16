// Shared state of the offline render host (B15): the sub-pixel jitter of the sample being drawn (applied after the
// camera rig), the post stack's composer (its effect clock is set per sample, so time-based effects such as grain
// are deterministic) and the tag that hides editor-only objects (grid) in renders.
// R1: `motion` is set for Draft/Standard video renders: the whip blur pass streaks fast camera turns between frames.
// PERF10: `commitPending` names a change made inside a render step that React applies (a camera cut, the shadow
// casters); the host commits it and draws the frame again before handing it out.
import type { EffectComposer } from 'postprocessing';

export const offlineFrame: {
  /** Drawing-buffer pixels; null when not jittering. */
  jitter: readonly [number, number] | null;
  composer: EffectComposer | null;
  /** R1: the view's orientation at the previous step (x, y, z, w) and the shutter; null outside video renders. */
  motion: { shutter: number; prev: [number, number, number, number] | null } | null;
  /** PERF1: true while a render step draws (the probe runs only then). */
  drawing: boolean;
  /** PERF1: fields the probe repaired during the running render. */
  probeNotes: Set<string>;
  /** PERF10: an uncommitted change React applies ('cut' wins over 'lights'); null when React is current. */
  commitPending: 'cut' | 'lights' | null;
} = { jitter: null, composer: null, motion: null, drawing: false, probeNotes: new Set(), commitPending: null };

/** `userData` flag of objects that never show in renders (the editor grid). */
export const EDITOR_HELPER = 'editorHelper';

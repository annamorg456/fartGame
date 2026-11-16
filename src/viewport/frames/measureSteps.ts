// Measure steps (PERF6, SPEC §45.6): while the cloth sampler steps the scene to record what the bodies do, nothing is
// drawn, so the frame callbacks that only feed the picture skip their work: SMOOTH1's passes, the hair solve, the
// post composer, the particle depth prepass, selection boxes and the HUD's frame times. Everything that poses or
// places bodies, props and attachments (and everything with state a later frame reads) still runs, so the recording
// is the same. Renders never use measure steps. React-free.

/** True inside the cloth sampler's steps (frame callbacks check it). */
export const measureSteps = { active: false };

interface MeasureHook {
  begin(): void;
  end(): void;
}

const hooks = new Set<MeasureHook>();

/** Runs `begin` when measure steps start and `end` when they stop (e.g. the composer's render stubbed out). */
export function onMeasureSteps(hook: MeasureHook): () => void {
  hooks.add(hook);
  return () => {
    hooks.delete(hook);
  };
}

export function beginMeasureSteps(): void {
  if (measureSteps.active) return;
  measureSteps.active = true;
  for (const hook of hooks) hook.begin();
}

export function endMeasureSteps(): void {
  if (!measureSteps.active) return;
  for (const hook of hooks) hook.end();
  measureSteps.active = false;
}

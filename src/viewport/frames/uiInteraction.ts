// UI drags as interaction sources (PERF5, SPEC §45.5): a drag that starts on a slider, a number field's scrub
// handle, the timeline (scrubbing, block and key drags) or a panel splitter begins the 'pointer' source once the
// pointer really moves (a click is not an interaction) and ends it on release, so the viewport draws cheap frames
// while the value changes and one full frame after. Every pointer and key event also feeds the interaction watchdog.
// React-free.
import { interaction } from '../../quality/index.ts';

/** Where a drag counts as an interaction. */
export const UI_DRAG_SELECTOR = '.slider, [role="slider"], .number-field__axis, .timeline, .splitter';
/** Pixels the pointer must move before a press becomes a drag. */
const DRAG_PX = 3;
const SOURCE = 'pointer';

/** Installs the document listeners; returns the remover. */
export function installUiInteraction(): () => void {
  let press: { x: number; y: number; pointerId: number } | null = null;
  let dragging = false;

  const down = (e: PointerEvent): void => {
    interaction.touch();
    const target = e.target as Element | null;
    if (!target?.closest?.(UI_DRAG_SELECTOR)) return;
    press = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    dragging = false;
  };
  const move = (e: PointerEvent): void => {
    interaction.touch();
    if (!press || dragging || e.pointerId !== press.pointerId) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
    dragging = true;
    interaction.begin(SOURCE);
  };
  const up = (e: PointerEvent): void => {
    interaction.touch();
    if (!press || e.pointerId !== press.pointerId) return;
    press = null;
    if (dragging) interaction.end(SOURCE);
    dragging = false;
  };
  const key = (): void => interaction.touch();
  const blur = (): void => {
    press = null;
    if (dragging) interaction.end(SOURCE);
    dragging = false;
  };

  const capture = { capture: true } as const;
  window.addEventListener('pointerdown', down, capture);
  window.addEventListener('pointermove', move, capture);
  window.addEventListener('pointerup', up, capture);
  window.addEventListener('pointercancel', up, capture);
  window.addEventListener('keydown', key, capture);
  window.addEventListener('blur', blur);
  return () => {
    window.removeEventListener('pointerdown', down, capture);
    window.removeEventListener('pointermove', move, capture);
    window.removeEventListener('pointerup', up, capture);
    window.removeEventListener('pointercancel', up, capture);
    window.removeEventListener('keydown', key, capture);
    window.removeEventListener('blur', blur);
    if (dragging) interaction.end(SOURCE);
  };
}

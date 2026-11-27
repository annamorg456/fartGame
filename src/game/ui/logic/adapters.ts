// Settings and keys that reach into the running game from LA's side (GAME_LANES LA 8), until LC moves them into LB's
// files (notes "For the merge"): mouse sensitivity and invert Y (extra look deltas through the input module), Auto
// timing for the bar (a press when the cursor crosses the aimed zone), the volume (the live mixer's master gain), the
// dress level (the save), Esc for the pause menu, P for the phone.
import { mixer } from '../../../app/audioActions.ts';
import { mouseDelta, type Settings } from '../../core/settings.ts';
import { input } from '../../world/input.ts';
import { useSessionUi } from '../../world/sessionRun.ts';
import { game } from '../../world/store.ts';
import { holdWorld, setPaused } from './pause.ts';
import { loadSettings, saveSettings } from './settingsSlot.ts';
import { logic, useLogic } from './store.ts';

/** Changes a setting (saved, applied). */
export function updateSettings(next: Settings): void {
  const prev = logic.get().settings;
  logic.set({ settings: next });
  saveSettings(next);
  if (next.dress !== prev.dress) game.patchSave((s) => ({ ...s, dress: next.dress }));
}

function applyVolume(v: number): void {
  // any: LiveMixer keeps its master gain private (LC: a LiveMixer.setVolume in the engine replaces this).
  const master = (mixer as unknown as { master: GainNode | null }).master;
  if (master && Math.abs(master.gain.value - v) > 1e-3) master.gain.value = v;
}

/** The zone Auto timing aims for on each bar (a natural spread, not always DEADLY). */
function autoTarget(): 'deadly' | 'strong' | 'normal' {
  const x = Math.random();
  return x < 0.3 ? 'deadly' : x < 0.75 ? 'strong' : 'normal';
}

export function installAdapters(): () => void {
  // Scripted browsers (the S1 smoke check, LB's visual checks) get no story or random events and no hints unless they
  // turn them on (logic.set), so LA's dialogs never block a script written for the plain loop. Not saved.
  const loaded = loadSettings();
  const scripted = typeof navigator !== 'undefined' && navigator.webdriver;
  logic.set({ settings: scripted ? { ...loaded, events: false, hints: false } : loaded });
  const onMouse = (e: MouseEvent): void => {
    if (!document.pointerLockElement) return;
    const s = logic.get().settings;
    if (s.mouse === 1 && !s.invertY) return;
    const want = mouseDelta(s, e.movementX, e.movementY);
    input.look(want.dx - e.movementX, want.dy - e.movementY);
  };
  window.addEventListener('mousemove', onMouse);
  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.target instanceof HTMLInputElement) return;
    const g = game.get();
    const l = logic.get();
    if (e.code === 'Escape') {
      if (l.overlay && l.overlay !== 'pause') logic.set({ overlay: l.paused?.menu ? 'pause' : null });
      else if (l.paused?.menu) setPaused(false);
      else if (l.paused) return;
      else if (!g.dialog && !g.fridgeOpen && !l.question && (g.phase === 'roam' || g.phase === 'session')) setPaused(true);
    } else if (e.code === 'KeyP' && g.phase === 'roam' && !g.dialog && !g.fridgeOpen && !l.overlay) {
      if (l.progress?.flags.includes('phone')) logic.set({ overlay: 'phone' });
      else game.toast('No delivery app yet. (Chapter 2.)', 2.5);
    }
  };
  window.addEventListener('keydown', onKey);
  // Auto timing: one press per bar, when the cursor is inside the aimed zone.
  let aim: { phase: string; target: ReturnType<typeof autoTarget>; pressed: boolean } | null = null;
  const offBar = useSessionUi.subscribe((u) => {
    if (!logic.get().settings.autoBar || (u.phase !== 'aim' && u.phase !== 'run')) {
      if (aim && u.phase !== aim.phase) aim = null;
      return;
    }
    if (!aim || aim.phase !== u.phase) aim = { phase: u.phase, target: autoTarget(), pressed: false };
    if (aim.pressed) return;
    if (Math.abs(u.cursor - 0.5) <= u.zones[aim.target] * 0.8) {
      aim.pressed = true;
      input.press('Space');
    }
  });
  // A run's quick bar is a new 'run' phase after each press: re-arm when the run index moves.
  let lastRun = 1;
  const offRun = useSessionUi.subscribe((u) => {
    if (u.run !== lastRun) {
      lastRun = u.run;
      if (aim) aim = null;
    }
  });
  // The phone holds the world while it is open.
  const offPhone = useLogic.subscribe((s, p) => {
    if (s.overlay === 'phone' && p.overlay !== 'phone') holdWorld(true);
    else if (s.overlay !== 'phone' && p.overlay === 'phone') holdWorld(false);
  });
  const vol = setInterval(() => applyVolume(logic.get().settings.volume), 1000);
  const offVol = useLogic.subscribe((s, p) => {
    if (s.settings.volume !== p.settings.volume) applyVolume(s.settings.volume);
  });
  return () => {
    window.removeEventListener('mousemove', onMouse);
    window.removeEventListener('keydown', onKey);
    offBar();
    offRun();
    offVol();
    offPhone();
    clearInterval(vol);
  };
}

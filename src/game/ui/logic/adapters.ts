// Settings and keys from LA's screens into the running game (GAME_LANES LA 8; wired at the merge): mouse sensitivity,
// invert Y and Auto timing go to the world's play settings (world/playSettings.ts: the camera and the session's bar read
// them), the volume to the live mixer, the quality to the game's quality levels, the dress level to the save; Esc for
// the pause menu, P for the phone.
import { mixer } from '../../../app/audioActions.ts';
import type { Settings } from '../../core/settings.ts';
import { setPlaySettings } from '../../world/playSettings.ts';
import { setGameQuality } from '../../world/quality.ts';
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

/** Pushes the settings into the world: the look, Auto timing, the volume, the quality. */
function applySettings(s: Settings, prev: Settings | null): void {
  setPlaySettings({ mouse: s.mouse, invertY: s.invertY, autoBar: s.autoBar });
  mixer.setVolume(s.volume);
  // The game has two quality levels: Low, and High (Medium and High; the engine's adaptive ladder steps down further).
  if (!prev || prev.quality !== s.quality) setGameQuality(s.quality === 'low' ? 'low' : 'high');
}

export function installAdapters(): () => void {
  // Scripted browsers (the S1 smoke check, LB's visual checks) get no story or random events and no hints unless they
  // turn them on (logic.set), so LA's dialogs never block a script written for the plain loop. Not saved.
  const loaded = loadSettings();
  const scripted = typeof navigator !== 'undefined' && navigator.webdriver;
  logic.set({ settings: scripted ? { ...loaded, events: false, hints: false } : loaded });
  applySettings(logic.get().settings, null);
  const offSettings = useLogic.subscribe((s, p) => {
    if (s.settings !== p.settings) applySettings(s.settings, p.settings);
  });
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
  // The phone holds the world while it is open.
  const offPhone = useLogic.subscribe((s, p) => {
    if (s.overlay === 'phone' && p.overlay !== 'phone') holdWorld(true);
    else if (s.overlay !== 'phone' && p.overlay === 'phone') holdWorld(false);
  });
  return () => {
    window.removeEventListener('keydown', onKey);
    offSettings();
    offPhone();
  };
}

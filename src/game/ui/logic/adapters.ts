// Settings and keys from LA's screens into the running game (GAME_LANES LA 8; wired at the merge): mouse sensitivity,
// invert Y and Auto timing go to the world's play settings (world/playSettings.ts: the camera and the session's bar read
// them), the volume to the live mixer, the quality to the game's quality levels, the dress level to the save; Esc for
// the pause menu, P for the phone.
import type { Settings } from '../../core/settings.ts';
import { setPlaySettings } from '../../world/playSettings.ts';
import { bridge } from '../../world/bridge.ts';
import { game } from '../../world/store.ts';
import { holdWorld, setPaused } from './pause.ts';
import { loadSettings } from './settingsSlot.ts';
import { logic, useLogic } from './store.ts';

export { updateSettings } from './settingsUpdate.ts';

/** Pushes the settings into the world: the look, Auto timing, the volume, the quality. */
function applySettings(s: Settings, prev: Settings | null): void {
  setPlaySettings({ mouse: s.mouse, invertY: s.invertY, autoBar: s.autoBar, lighting: s.lighting, events: s.events, askBare: s.askBare });
  bridge.get().setVolume(s.volume);
  // The runtime maps the level to its own (the studio: Low, and High for Medium and High; the lean engine: its tiers).
  if (!prev || prev.quality !== s.quality) bridge.get().setQuality(s.quality);
}

/** `keys: false` (the lean page): only the phone key; the page loads and applies the settings and owns Esc itself. */
export function installAdapters(o: { keys?: boolean } = {}): () => void {
  const keys = o.keys ?? true;
  let offSettings = (): void => undefined;
  if (keys) {
    // Scripted browsers (the S1 smoke check, LB's visual checks) get no story or random events and no hints unless they
    // turn them on (logic.set), so LA's dialogs never block a script written for the plain loop. Not saved.
    const loaded = loadSettings();
    const scripted = typeof navigator !== 'undefined' && navigator.webdriver;
    logic.set({ settings: scripted ? { ...loaded, events: false, hints: false } : loaded });
    applySettings(logic.get().settings, null);
    offSettings = useLogic.subscribe((s, p) => {
      if (s.settings !== p.settings) applySettings(s.settings, p.settings);
    });
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.target instanceof HTMLInputElement) return;
    const g = game.get();
    const l = logic.get();
    if (e.code === 'Escape') {
      if (!keys) {
        if (l.overlay === 'phone') logic.set({ overlay: null });
        return;
      }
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

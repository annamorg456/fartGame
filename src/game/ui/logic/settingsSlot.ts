// The settings in localStorage (the game page's own origin; GAME_LANES LA 8). Not part of a save: they belong to the
// player, not to a game.
import { parseSettings, type Settings } from '../../core/settings.ts';

const KEY = 'pass-out.settings.1';

export function loadSettings(): Settings {
  try {
    return parseSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return parseSettings(null);
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the settings last for this visit.
  }
}

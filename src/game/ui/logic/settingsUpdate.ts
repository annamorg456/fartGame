// Changing a setting from the screens (saved; the dress level into the save). Split from adapters.ts so the settings
// screen works on both runtimes (E1): each runtime applies the settings it reads (the studio: adapters.ts; the lean
// engine: engine/boot.tsx). No React.
import type { Settings } from '../../core/settings.ts';
import { game } from '../../world/store.ts';
import { saveSettings } from './settingsSlot.ts';
import { logic } from './store.ts';

/** Changes a setting (saved, applied by the running world's subscriber). */
export function updateSettings(next: Settings): void {
  const prev = logic.get().settings;
  logic.set({ settings: next });
  saveSettings(next);
  if (next.dress !== prev.dress) game.patchSave((s) => ({ ...s, dress: next.dress }));
}

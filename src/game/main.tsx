// Entry point of the game (game.html, docs/GAME_PLAN.md §12.1). Boot order: styles, the asset list, the live audio
// that follows the timeline, the preset lights of loaded documents, input, then React. The studio editor stays at
// index.html; this page shares its engine (the document runtime and the viewport's views), not its UI.
import '@fontsource-variable/inter';
import '../ui/tokens.css';
import './ui/game.css';
import './ui/hud.css';
import './ui/session.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadAssets } from '../app/assets.ts';
import { installAudioPlayback } from '../app/audioPlayback.ts';
import { installPresetLightSync } from '../app/lightActions.ts';
import { installViewStyle } from '../app/viewStyle.ts';
import { useLightHelpers } from '../viewport/lights/LightHelper.tsx';
import { editor } from '../app/editorStore.ts';
import { GameApp } from './ui/GameApp.tsx';
import { installInput } from './world/input.ts';
import { installGameQuality } from './world/quality.ts';
import { setCardCoverage } from '../character/materials/cutout.ts';

installGameQuality();
// Hair, brows and lashes as a plain cut-out: the real-time frame is single-sampled (no dithered card edges).
setCardCoverage(false);
void loadAssets();
installAudioPlayback();
installPresetLightSync();
installViewStyle();
installInput();
// No editor helpers in the game: light and emitter icons hidden, no safe-frame overlays while the film cameras play.
useLightHelpers.setState({ hidden: true });
editor.set({ overlays: { safeFrame: false, safeAreas: false, thirds: false, centerCross: false } });

if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('perf')) {
  // Dev/test hook (window.passOut) for the smoke check and console poking; in a production build only with ?perf (the
  // perf gate, tools/gamePerf.mjs). A lazy chunk: never loaded by players.
  void import('./dev/devHooks.ts').then((m) => m.installGameDevHooks());
}

const root = document.getElementById('game-root');
if (!root) throw new Error('Missing #game-root element');
createRoot(root).render(
  <StrictMode>
    <GameApp />
  </StrictMode>,
);

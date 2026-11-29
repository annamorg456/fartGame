// The game on the old studio runtime (game.html?engine=studio, opt-in since 2026-11-29; main.tsx picks it).
// Boot order: the asset list, the live audio that follows the timeline, the preset lights of loaded documents, input,
// the runtime bridge for the shared screens, then React. This page shares the studio's engine (the document runtime and
// the viewport's views), not its UI.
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
import { mixer } from '../app/audioActions.ts';
import { playback } from '../app/playback.ts';
import { bridge } from './world/bridge.ts';
import { createSceneHost } from './world/sceneHost.ts';
import { dropSession, setDefaultSessionHooks } from './world/sessionFlow.ts';
import { setGameQuality } from './world/quality.ts';

installGameQuality();
// Hair, brows and lashes as a plain cut-out: the real-time frame is single-sampled (no dithered card edges).
setCardCoverage(false);
void loadAssets();
installAudioPlayback();
installPresetLightSync();
installViewStyle();
installInput();
// The shared screens' services on this runtime: the mixer's bus, the replay of the best hit (the session's timeline
// sought back a little before it, played for 5.6 s), who is home (world/roam.ts); E2A: the scene host and the session
// hooks for LA's director, the pause menu's hold and Save and quit, the volume and the quality (two levels: Low, and High
// for Medium and High; the engine's adaptive ladder steps down further).
bridge.set({
  audio: () => {
    const ctx = mixer.context();
    const out = mixer.output;
    return ctx && out ? { ctx, out } : null;
  },
  createHost: (story) => createSceneHost(story),
  setDefaultSessionHooks,
  holdPlayback: (on) => {
    const playing = playback.get().playing;
    if (on && playing) playback.pause();
    else if (!on) playback.play();
    return playing;
  },
  dropSession,
  setVolume: (v) => mixer.setVolume(v),
  setQuality: (q) => setGameQuality(q === 'low' ? 'low' : 'high'),
  replay: (bestAt) => new Promise<void>((done) => {
    playback.seek(Math.max(0, bestAt - 1.3));
    playback.play();
    window.setTimeout(() => {
      playback.pause();
      done();
    }, 5600);
  }),
});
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

// The game on the lean runtime (game.html?engine=lean; docs/EFFICIENCY_PLAN.md §4): input, the shared screens'
// services (the bridge: who is home, the audio bus), the settings applied to this runtime (look, Auto timing, volume,
// quality tier), the dev hooks (dev server, or ?perf), then React. Never imports the studio runtime.
import './lean.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Settings } from '../core/settings.ts';
import { loadSettings } from '../ui/logic/settingsSlot.ts';
import { logic, useLogic } from '../ui/logic/store.ts';
import { bridge } from '../world/bridge.ts';
import { installInput } from '../world/input.ts';
import { setPlaySettings } from '../world/playSettings.ts';
import { audioBus, setVolume } from './audio.ts';
import { afterFrame, installLeanDevHooks } from './devHooks.ts';
import { LeanApp } from './LeanApp.tsx';
import { abortSession, replayBest, roamNow, setDefaultHooks } from './flow.ts';
import { createLeanHost } from './host.ts';
import { saveTier } from './quality.ts';
import { leanWorld } from './world.ts';

installInput();
// Who is home (E2A): Sophie and the household's girls in the house now (the HUD, the fridge's "for whom").
bridge.set({ home: () => ['sophie', ...(roamNow()?.girls.present().map((g) => g.id) ?? [])], audio: () => audioBus(), replay: () => replayBest() });
// E2A: lane LA's runtime on this page (ui/logic/runtime.ts, installed by LeanApp): the director's host, the sessions'
// default hooks, the request screens' hold (the world holds through the store's pause), Save and quit, the volume and
// the quality.
bridge.set({
  createHost: (story) => createLeanHost(story),
  setDefaultSessionHooks: setDefaultHooks,
  holdPlayback: () => false,
  dropSession: abortSession,
  setVolume,
  setQuality: (q) => {
    leanWorld()?.renderer.setTier(q);
    saveTier(q);
  },
});

// The settings the lean runtime reads (the studio runtime's are in ui/logic/adapters.ts). Scripted browsers start with
// the story's events and hints off (LA D13), as on the studio runtime.
const loaded = loadSettings();
const scripted = typeof navigator !== 'undefined' && navigator.webdriver;
logic.set({ settings: scripted ? { ...loaded, events: false, hints: false } : loaded });
const apply = (s: Settings, prev: Settings | null): void => {
  setPlaySettings({ mouse: s.mouse, invertY: s.invertY, autoBar: s.autoBar, lighting: s.lighting, events: s.events, askBare: s.askBare });
  setVolume(s.volume);
  const w = leanWorld();
  if (w && prev && prev.quality !== s.quality) {
    w.renderer.setTier(s.quality);
    saveTier(s.quality);
  }
};
apply(logic.get().settings, null);
useLogic.subscribe((s, p) => {
  if (s.settings !== p.settings) apply(s.settings, p.settings);
});

if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('perf')) installLeanDevHooks();
// The story's and the requests' dev hooks (window.passOutLogic: the full smoke check); the dev server only.
if (import.meta.env.DEV) void import('../dev/logicHooks.ts').then((m) => m.installLogicHooks());

const root = document.getElementById('game-root');
if (!root) throw new Error('Missing #game-root element');
createRoot(root).render(
  <StrictMode>
    <LeanApp />
  </StrictMode>,
);

// The capture hook reads the canvas right after a drawn frame.
const wire = window.setInterval(() => {
  const w = leanWorld();
  if (!w) return;
  w.onFrame = afterFrame;
  window.clearInterval(wire);
}, 50);

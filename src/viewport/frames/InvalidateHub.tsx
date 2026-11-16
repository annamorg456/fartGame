// The demand frame loop's hub (PERF5, SPEC §45.5). The editor Canvas has the constant frameloop 'demand'; this
// component asks R3F for frames when something changed:
// - every store the viewport draws from (document, editor, playback, quality, interaction, lighting, assets, loading,
//   cloth status, …) and the R3F store itself (size, pixel ratio, camera) invalidate on change, followed by a short
//   settle tail (CHANGE_TAIL_MS) for what takes a frame or two to show (imperative rebuilds, attachments);
//   changes made inside a frame are left to that frame (React re-renders invalidate through R3F itself);
// - holds keep frames coming: playback, live Fart previews, the loading screen, cloth sampling and baking;
// - frame callbacks that are still settling call requestFrame() (activity.ts);
// - async loads (the B15 load tracker) and a tab becoming visible invalidate;
// - profile.demandFrames off (a setting) draws every refresh as before;
// - PERF9: profile.frameCap (the battery saver) spaces continuous frames to at most frameCap per second (a timer
//   asks for the next one; changes still draw at once).
// It also drives the editor tier (interaction.ts + playback), feeds the interaction watchdog, recognises UI drags
// (uiInteraction.ts) and resets the clock after an idle gap, so the first frame's dt is not the whole pause.
import { addAfterEffect, addEffect, addTail, useFrame, useStore, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { StoreApi } from 'zustand';
import { useAssets } from '../../app/assets.ts';
import { useEditor } from '../../app/editorStore.ts';
import { useTransientEmitters } from '../../app/particleActions.ts';
import { usePlayback } from '../../app/playback.ts';
import { useChaos } from '../../app/chaosActions.ts';
import { useContacts } from '../../app/contactActions.ts';
import { usePathEditor } from '../../app/cameraMoveActions.ts';
import { useStackUi } from '../../app/stackPresetActions.ts';
import { useVoiceEnvelopes } from '../../app/voiceActions.ts';
import { useLayout } from '../../app/layout.ts';
import { loadTracker } from '../../assets/loadTracker.ts';
import { docs } from '../../document/store.ts';
import { interaction, qualityActions, qualityStore, resolveProfile, tierFor } from '../../quality/index.ts';
import { useClothStatus } from '../cloth/clothBakes.ts';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { useLightHelpers } from '../lights/LightHelper.tsx';
import { useSceneLoading } from '../loading/sceneLoading.ts';
import { useOutfitPending } from '../views/outfitPending.ts';
import { useWalls } from '../views/wallStore.ts';
import { bindInvalidate, frameActivity, pulseFrames, setFrameHold } from './activity.ts';
import { drawnFrames } from './drawnFrames.ts';
import { installUiInteraction } from './uiInteraction.ts';

/** Frames keep coming this long after a change (imperative rebuilds, attachments and bounds settle in). */
export const CHANGE_TAIL_MS = 200;
/** PERF9: a capped frame is asked for this much before its slot (the next display refresh lands in it). */
const CAP_LEAD_MS = 8;

type Subscribable = Pick<StoreApi<unknown>, 'subscribe'>;

/** The stores whose changes the viewport shows. */
const STORES: readonly Subscribable[] = [
  docs.store, useEditor, usePlayback, qualityStore, interaction.store, useViewportLighting, useAssets, useSceneLoading,
  useClothStatus, useTransientEmitters, useLightHelpers, useWalls, useOutfitPending, useChaos, useContacts, usePathEditor,
  useStackUi, useVoiceEnvelopes, useLayout,
] as unknown as Subscribable[];

let inFrame = false;
/** PERF9: the pending capped frame. */
let capTimer = 0;
/** The loop stopped after its last frame (R3F's tail effect): the next frame resets the clock. */
let stopped = true;

export function InvalidateHub() {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const root = useStore();

  useEffect(() => {
    const changed = (): void => {
      if (inFrame) return;
      invalidate();
      pulseFrames(CHANGE_TAIL_MS);
    };
    bindInvalidate(invalidate);
    const unsubscribe = STORES.map((store) => store.subscribe(changed));
    unsubscribe.push(root.subscribe(changed));
    unsubscribe.push(loadTracker.subscribe(changed));
    // The tier: an interaction wins over playback (PERF5); renders replace the whole profile anyway.
    const tier = (): void => {
      qualityActions.setTier(tierFor(interaction.isInteracting(), usePlayback.getState().playing));
    };
    unsubscribe.push(interaction.store.subscribe(tier), usePlayback.subscribe(tier));
    tier();
    // Holds that follow a state.
    const holds = (): void => {
      setFrameHold('playback', usePlayback.getState().playing);
      setFrameHold('transient', useTransientEmitters.getState().items.length > 0);
      setFrameHold('loading', useSceneLoading.getState().visible);
      const phase = useClothStatus.getState().phase;
      setFrameHold('cloth', phase === 'sampling' || phase === 'baking');
    };
    unsubscribe.push(usePlayback.subscribe(holds), useTransientEmitters.subscribe(holds), useSceneLoading.subscribe(holds),
      useClothStatus.subscribe(holds));
    holds();
    const visible = (): void => {
      if (document.visibilityState === 'visible') changed();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    const removeUi = installUiInteraction();
    // A fresh clock after the loop stopped (R3F's getDelta would return the whole pause), and the in-frame flag.
    const removeBefore = addEffect(() => {
      inFrame = true;
      const state = get();
      if (stopped && state.frameloop !== 'never') state.clock.getDelta();
      drawnFrames.newBurst = stopped;
      stopped = false;
    });
    const removeAfter = addAfterEffect(() => {
      inFrame = false;
    });
    const removeTail = addTail(() => {
      stopped = true;
    });
    invalidate();
    return () => {
      for (const off of unsubscribe) off();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
      removeUi();
      removeBefore();
      removeAfter();
      removeTail();
      for (const key of ['playback', 'transient', 'loading', 'cloth']) setFrameHold(key, false);
      bindInvalidate(null);
    };
  }, [invalidate, get, root]);

  // First of every frame: keep the loop going while something holds frames (or demand frames are off).
  useEffect(() => () => window.clearTimeout(capTimer), []);
  useFrame((state) => {
    drawnFrames.count(performance.now());
    if (state.frameloop === 'never') return;
    const profile = resolveProfile();
    if (frameActivity.continuous() || !profile.demandFrames) {
      // PERF9: the battery saver's cap: the next continuous frame comes in its slot, not at the next refresh.
      if (profile.frameCap > 0) {
        window.clearTimeout(capTimer);
        capTimer = window.setTimeout(() => invalidate(), Math.max(0, 1000 / profile.frameCap - CAP_LEAD_MS));
      } else invalidate();
    }
    interaction.checkWatchdog();
  }, -1500);

  return null;
}

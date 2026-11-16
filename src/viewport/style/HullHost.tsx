// The hull outlines' frame callbacks (ANIME4, SPEC §46.5): hulls in at 0.86 (after SubdivDriver at 0.85, so the
// SMOOTH1 views carry this frame's material and compact index, and after character culling, whose part lists must not
// see them), out again at 1.5 with the style restore. Always mounted by StyleSwap; the callbacks read the profile
// each frame, so a style without outlines (Standard) runs nothing but that check. The scope is the profile's
// `animeOutlines` (renders 'all').
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { docs } from '../../document/store.ts';
import { styleDefinition } from '../../style/registry.ts';
import { currentQualitySettings } from '../lighting/quality.ts';
import { applyHulls, hullState, restoreHulls } from './hulls.ts';
import { animeSettingsFor } from './swap.ts';

export function HullHost() {
  const scene = useThree((s) => s.scene);

  useFrame(() => {
    const profile = currentQualitySettings();
    if (!styleDefinition(profile.style).outlines) {
      hullState.scope = null;
      return;
    }
    const doc = docs.store.getState().doc;
    applyHulls(scene, { outline: animeSettingsFor(doc.render.anime).outline, scope: profile.animeOutlines, entities: doc.entities });
  }, 0.86);

  useFrame(() => {
    restoreHulls();
  }, 1.5);

  useEffect(() => () => {
    restoreHulls();
    hullState.scope = null;
  }, []);

  return null;
}

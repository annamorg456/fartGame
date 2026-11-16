// The style swap's frame callbacks (ANIME2, SPEC §46.2): variants on right before the first scene render of the frame
// (0.848: after the soft-tissue and soft-furniture drivers, before SubdivDriver at 0.85, which makes the smooth views
// follow their source's material), sources back right after the composer's render (1) and anything else that draws
// in the frame. Mounts the anime light rig while the resolved style uses it, and the hull outlines (ANIME4). In
// Standard nothing runs: no traversal, no material or light is touched (golden frames, §46.0). Follow-up #43: the
// particle materials' shared "drawn" switch follows the frame's style (renders step these callbacks too).
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { docs } from '../../document/store.ts';
import { drawnEffects } from '../../particles/systems.ts';
import { styleDefinition } from '../../style/registry.ts';
import { setCompileWrap } from '../loading/sceneLoading.ts';
import { currentQualitySettings, useProfileValue } from '../lighting/quality.ts';
import { AnimeLightRig } from './AnimeLightRig.tsx';
import { KeyLightGizmo } from './KeyLightGizmo.tsx';
import { HullHost } from './HullHost.tsx';
import { applyStyle, restoreStyle, withStyleApplied } from './swap.ts';

export function StyleSwap() {
  const style = useProfileValue((p) => p.style);
  const scene = useThree((s) => s.scene);
  const styled = style !== 'standard';

  useFrame(() => {
    const now = currentQualitySettings().style;
    drawnEffects.uDrawn.value = styleDefinition(now).effects === 'drawn' ? 1 : 0;
    if (now === 'standard') return;
    applyStyle(scene, now, docs.store.getState().doc.render.anime);
  }, 0.848);

  useFrame(() => {
    restoreStyle();
  }, 1.5);

  useEffect(() => () => restoreStyle(), []);

  // The loading screen compiles the variants with the swap applied (§20.2), not the sources the frame never draws.
  useEffect(() => setCompileWrap((compile) => {
    const now = currentQualitySettings().style;
    if (now === 'standard') return compile();
    return withStyleApplied(scene, now, docs.store.getState().doc.render.anime, compile);
  }), [scene]);

  // ANIME3: the key gizmo shows with the rig while the Anime panel's Light group is open. ANIME4: the hull outlines.
  // The hulls' callbacks are always mounted (they read the profile each frame, like the swap): a render in another
  // style than the viewport's draws its outlines from its first step.
  return (
    <>
      <HullHost />
      {styled && styleDefinition(style).lightRig === 'anime' ? <><AnimeLightRig /><KeyLightGizmo /></> : null}
    </>
  );
}

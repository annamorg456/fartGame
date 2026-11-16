// Camera effects in the post stack while looking through a camera (C1, SPEC §25.1): depth of field (set distance, or
// "focus on" a target that is tracked every frame, bone-resolved: the face by default) and, in Preview (HQ) mode,
// the render-time vignette and grain. DOF goes before tone mapping (HDR), vignette and grain after it (§34.4 order).
// PERF9: the adaptive rung mutes DOF (profile.dofMuted) instead of unmounting it, so stepping never recompiles.
import { DepthOfField, Noise, Vignette } from '@react-three/postprocessing';
import type { DepthOfFieldEffect } from 'postprocessing';
import { BlendFunction } from 'postprocessing';
import { useRef } from 'react';
import { Vector3 } from 'three';
import { useDoc, useEditor } from '../../app/editorStore.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { bokehScale, depthOfField } from '../../cameras/model.ts';
import type { CameraEntity } from '../../document/types.ts';
import { currentQualitySettings, useQualitySettings } from '../lighting/quality.ts';
import { setEffectMuted } from './effectMute.ts';
import { sceneTargets } from '../views/cameraTargets.ts';
import { lookThroughLens, lookThroughPose } from '../views/CameraRig.tsx';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { styleDefinition } from '../../style/registry.ts';
import { animeSettingsFor } from '../style/swap.ts';

const point = new Vector3();

function useLookThroughCamera<T>(select: (camera: CameraEntity) => T, fallback: T): T {
  const id = useEditor((s) => s.lookThrough);
  return useDoc((s) => {
    const entity = id ? s.doc.entities[id] : undefined;
    return entity?.kind === 'camera' ? select(entity) : fallback;
  });
}

/** Radial focus distance (the DOF shader measures view-space distance): the set distance or the target's. */
function focusDistance(camera: CameraEntity): number {
  const focus = camera.dof.focus;
  if (focus.type === 'distance') return focus.distance;
  const target = sceneTargets.point(focus.targetId, focus.bone, point);
  return target ? Math.max(target.distanceTo(lookThroughPose.position), 0.05) : 3;
}

export function CameraDof() {
  const allowed = useQualitySettings().dof;
  const enabled = useLookThroughCamera((c) => c.dof.enabled, false) && allowed;
  const ref = useRef<DepthOfFieldEffect>(null);

  // After the rig placed the view (0.5), before the composer renders (1).
  useTimedFrame('post setup', (state) => {
    const effect = ref.current;
    // PERF5: the interaction tier mutes DOF (mounted, no recompile); PERF9: so does the adaptive rung.
    const profile = currentQualitySettings();
    setEffectMuted(effect, profile.effectsMuted || profile.dofMuted);
    const { lookThrough } = useEditor.getState();
    const camera = lookThrough ? sceneAtPlayhead().entities[lookThrough] : undefined;
    if (!effect || camera?.kind !== 'camera') return;
    const distance = focusDistance(camera);
    const focal = lookThroughLens.focalMm; // C2: the resolved lens (dolly zoom)
    const { near, far } = depthOfField(focal, camera.dof.fStop, distance);
    // Blur ramps to full over this distance from the focus plane: a little wider than the sharp zone.
    const zone = Math.min(far, distance * 10) - near;
    effect.cocMaterial.adoptCameraSettings(state.camera);
    effect.cocMaterial.focusDistance = distance;
    effect.cocMaterial.focusRange = Math.min(Math.max(zone * 1.5, 0.05), 50);
    effect.bokehScale = bokehScale(focal, camera.dof.fStop) * 2.5;
  }, 0.7);

  if (!enabled) return null;
  return <DepthOfField ref={ref} focusDistance={3} focusRange={1} bokehScale={2.5} />;
}

/**
 * Vignette and grain: render-time effects, previewed with the HQ (Preview) toggle on (and in offline renders, B15).
 * ANIME3 (§46.3): in a style with its own colour (Anime) only with "Use camera look".
 */
export function CameraLook() {
  const { lookFx: hq, style } = useQualitySettings();
  const ownColor = styleDefinition(style).post.toneMapping === 'neutral';
  const cameraLook = useDoc((s) => !ownColor || animeSettingsFor(s.doc.render.anime).color.useCameraLook);
  const vignette = useLookThroughCamera((c) => c.effects.vignette, 0);
  const grain = useLookThroughCamera((c) => c.effects.grain, 0);
  if (!hq || !cameraLook) return null;
  return (
    <>
      {vignette > 0 && <Vignette offset={0.5 - vignette * 0.25} darkness={vignette * 0.85} />}
      {grain > 0 && <Noise premultiply blendFunction={BlendFunction.OVERLAY} opacity={grain * 0.35} />}
    </>
  );
}

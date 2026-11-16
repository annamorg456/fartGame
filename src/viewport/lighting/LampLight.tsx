// A lamp prop's glow (SPEC §9.4, §34.2): since LGT1 the lamp's light is its practical light entity (LightView), and the
// lamp's shade and bulb glow only while that light is on, in its color, scaled by its level (so keyed fades and
// switches glow in step). Lamps never cast shadows from their own geometry (the shade would block the light).
import { useLayoutEffect, useRef } from 'react';
import { Color, LinearSRGBColorSpace, type Mesh, type Object3D } from 'three';
import { playback } from '../../app/playback.ts';
import { useDoc } from '../../app/editorStore.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { disposeLampGlow, setLampGlow } from '../../assets/lampGlow.ts';
import type { AssetEntry } from '../../assets/manifest.ts';
import type { Id } from '../../document/types.ts';
import { flickerFactor, lightColorLinear } from '../../rooms/lighting/lightEntity.ts';
import { LAMP_CANDELA } from '../../rooms/lighting/resolve.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

const color = new Color();

export function LampGlow({ id, model, light }: { id: Id; model: Object3D; light: NonNullable<AssetEntry['light']> }) {
  const practicalId = useDoc((s) => {
    for (const lid of s.doc.order) {
      const e = s.doc.entities[lid];
      if (e?.kind === 'light' && e.practical?.propId === id) return lid;
    }
    return null;
  });
  const last = useRef('');

  useTimedFrame('lights', () => {
    const scene = sceneAtPlayhead();
    const lamp = practicalId ? scene.entities[practicalId] : undefined;
    let level = 0;
    let hex = '#000000';
    if (lamp?.kind === 'light' && lamp.on && lamp.visible) {
      const reference = Math.max(1e-3, light.intensity * LAMP_CANDELA);
      // LGT2: a rig's dimming (TV glow, flashlight, party) dims the shade with the light.
      const dim = lamp.rigDim?.factor ?? 1;
      level = Math.min(1.5, (lamp.intensity * scene.lighting.intensity * dim * flickerFactor(lamp.flicker, playback.get().time)) / reference);
      const rgb = lightColorLinear(lamp.color, scene.lighting.temperatureShiftK);
      hex = `#${color.setRGB(rgb[0], rgb[1], rgb[2], LinearSRGBColorSpace).getHexString()}`;
    }
    const key = `${level.toFixed(3)}${hex}`;
    if (key === last.current) return;
    last.current = key;
    setLampGlow(model, { level, color: hex });
  }, -0.9);

  useLayoutEffect(() => {
    last.current = '';
    return () => disposeLampGlow(model);
  }, [model]);

  useLayoutEffect(() => {
    model.traverse((node) => {
      if ((node as Mesh).isMesh) node.castShadow = false;
    });
  }, [model]);

  return null;
}

// Room fog (SPEC §22.3): the scene fog of every visible fog emitter at the playhead (density and tint keyed over time),
// darkened by the lighting's particle tint like the clouds (fog color is unlit). The FogExp2 stays on the scene while
// a fog emitter exists (density 0 outside its window), so playback never recompiles shaders. The window backdrop and
// the particles have fog off.
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { FogExp2, LinearSRGBColorSpace } from 'three';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { useDoc } from '../../app/editorStore.ts';
import { combinedFog } from '../../particles/fog.ts';
import type { EmitterSpec } from '../../particles/params.ts';
import { sceneParticleTint } from './frames.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

export function ParticleFog() {
  const get = useThree((s) => s.get);
  const hasFog = useDoc((s) => Object.values(s.doc.entities).some((e) => e.kind === 'emitter' && e.params.effect === 'fog'));

  useEffect(() => {
    if (!hasFog) return;
    const { scene } = get();
    const fog = new FogExp2(0x8c8c8c, 0);
    scene.fog = fog;
    return () => {
      if (scene.fog === fog) scene.fog = null;
    };
  }, [hasFog, get]);

  useTimedFrame('particles', ({ scene }) => {
    const fog = scene.fog;
    if (!(fog instanceof FogExp2)) return;
    const shown = sceneAtPlayhead();
    const specs: EmitterSpec[] = [];
    for (const e of Object.values(shown.entities)) {
      if (e.kind === 'emitter' && e.visible && e.params.effect === 'fog') {
        specs.push({ params: e.params, mode: e.mode, start: e.start, seed: e.seed, sizeScale: 1 });
      }
    }
    const state = combinedFog(specs, playback.get().time);
    const tint = sceneParticleTint(shown);
    fog.density = state.density;
    fog.color.setRGB(state.color[0] * tint[0], state.color[1] * tint[1], state.color[2] * tint[2], LinearSRGBColorSpace);
  }, 0.5);

  return null;
}

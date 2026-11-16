// Live "Fart" previews (SPEC §22.4): each transient emitter comes from its character's hips (pelvis, 12 cm behind,
// 5 cm down) and plays on the wall clock from the press, so it shows in the editor while paused and during playback.
// Its path is recorded on the 30 Hz grid of its own clock. It removes itself when its window has passed. P5: with the
// Fart controls' "Lingering wisp" on, the preview also plays the wisp after the cloud, like a marker would.
import { useEffect, useMemo } from 'react';
import { endTransient, type TransientEmitter, useTransientEmitters } from '../../app/particleActions.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import type { SceneEvent } from '../../animation/timeline/model.ts';
import { eventSpec, eventWispSpec } from '../../particles/events.ts';
import { MAX_ACTIVE_TOTAL } from '../../particles/params.ts';
import type { PathFrame } from '../../particles/path.ts';
import { DEFAULT_LINGER } from '../../particles/presets/lingeringWisp.ts';
import { PELVIS_BONE, PELVIS_OFFSET } from '../../particles/presets.ts';
import { activeWindow } from '../../particles/schedule.ts';
import { EmitterRuntime, particleBudget } from './emitterRuntime.ts';
import { boneFrame, sceneParticleTint } from './frames.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

export function TransientEmitters() {
  const items = useTransientEmitters((s) => s.items);
  return <>{items.map((item) => <TransientView key={item.id} item={item} />)}</>;
}

function TransientView({ item }: { item: TransientEmitter }) {
  const runtime = useMemo(() => new EmitterRuntime(), []);
  const wisp = useMemo(() => new EmitterRuntime(), []);
  // P6: the preview plays the Fart controls' shape like a marker would (a marker at t = 0 of its own clock).
  const event = useMemo((): SceneEvent => ({
    id: item.id, t: 0, kind: 'fart', presetId: item.presetId, palette: item.palette, sizeScale: item.sizeScale, seed: item.seed,
    linger: { ...DEFAULT_LINGER },
    ...(item.shape ? { shape: item.shape } : {}), ...(item.overrides ? { overrides: item.overrides } : {}),
  }), [item]);
  const spec = useMemo(() => eventSpec(event), [event]);
  const wispSpec = useMemo(() => (item.linger ? eventWispSpec(event) : null), [item, event]);
  const end = useMemo(() => Math.max(activeWindow(spec.params, spec.mode, 0)[1],
    wispSpec ? activeWindow(wispSpec.params, wispSpec.mode, wispSpec.start)[1] : 0), [spec, wispSpec]);
  const key = `transient:${item.id}`;
  const wispKey = `transient-wisp:${item.id}`;
  useEffect(() => () => {
    runtime.dispose();
    wisp.dispose();
    particleBudget.report(key, 0);
    particleBudget.report(wispKey, 0);
  }, [runtime, wisp, key, wispKey]);

  useTimedFrame('particles', () => {
    const t = (performance.now() - item.startedAt) / 1000;
    if (t > end) {
      endTransient(item.id);
      return;
    }
    const scene = sceneAtPlayhead();
    const tint = sceneParticleTint(scene);
    const visible = scene.entities[item.characterId]?.visible ?? false;
    const frame = (out: PathFrame): boolean => boneFrame(item.characterId, PELVIS_BONE, [...PELVIS_OFFSET], out);
    const count = runtime.update(spec, { t, tint, visible, frame, cap: particleBudget.capFor(key, MAX_ACTIVE_TOTAL) });
    particleBudget.report(key, count);
    if (wispSpec) {
      particleBudget.report(wispKey, wisp.update(wispSpec, { t, tint, visible, frame, cap: particleBudget.capFor(wispKey, MAX_ACTIVE_TOTAL) }));
    }
  }, 0.5);

  return (
    <>
      <primitive object={runtime.group} />
      <primitive object={wisp.group} />
    </>
  );
}

// Trapped-gas releases in the viewport (SPEC §38.2, BL3): every release of a blanket (derived openings and manual
// release events, coverState.ts) bursts a cloud out of the opening, sized by the gas it lets out. The burst comes out of
// a bed-space point (the side hem, the head end or the foot end) and follows the bed. Transient, like fart events.
import { memo, useEffect, useMemo, useRef } from 'react';
import { Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { coverGas } from '../../app/coverState.ts';
import { useDoc } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { type Release, releaseBurst, releaseDirection } from '../../blanket/release.ts';
import { eventSpec } from '../../particles/events.ts';
import { MAX_ACTIVE_TOTAL } from '../../particles/params.ts';
import { createFrame, staticPath } from '../../particles/path.ts';
import { rootOf } from '../objects.ts';
import { EmitterRuntime, particleBudget } from './emitterRuntime.ts';
import { sceneParticleTint } from './frames.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { useStableItems } from './stableItems.ts';

export function ReleaseEmitters() {
  // PERF8: only scenes with a blanket follow the document (releases come from blankets), and unchanged releases keep
  // their objects, so a drag does not rebuild the release views.
  const doc = useDoc((s) => (Object.values(s.doc.entities).some((e) => e.kind === 'blanket') ? s.doc : null));
  const registry = useAssets((s) => s.registry);
  const derived = useMemo(() => {
    void registry;
    return doc ? coverGas(doc).releases : [];
  }, [doc, registry]);
  const releases = useStableItems(derived);
  return <>{releases.map((r) => <ReleaseView key={r.id} release={r} />)}</>;
}

/** The burst's emitter axis (the presets blow along their −Z). */
const AXIS = new Vector3(0, 0, -1);
const p = new Vector3();
const d = new Vector3();
const q = new Quaternion();
const bedQ = new Quaternion();
const bedS = new Vector3();
const bedP = new Vector3();

const ReleaseView = memo(function ReleaseView({ release }: { release: Release }) {
  const runtime = useMemo(() => new EmitterRuntime(), []);
  const spec = useMemo(() => eventSpec(releaseBurst(release)), [release]);
  const frameRef = useRef(createFrame());
  const key = `release:${release.id}`;
  useEffect(() => () => {
    runtime.dispose();
    particleBudget.report(key, 0);
  }, [runtime, key]);

  useTimedFrame('particles', () => {
    const frame = frameRef.current;
    const gas = coverGas();
    const scene = sceneAtPlayhead();
    const bedId = gas.blankets.get(release.blanketId)?.bedId;
    const bed = bedId ? rootOf(bedId) : null;
    const visible = !!bed && (scene.entities[release.blanketId]?.visible ?? false);
    if (bed) {
      bed.updateWorldMatrix(true, false);
      bed.matrixWorld.decompose(bedP, bedQ, bedS);
      p.set(...release.origin).applyMatrix4(bed.matrixWorld);
      d.set(...releaseDirection(release.side)).normalize().applyQuaternion(bedQ);
      q.setFromUnitVectors(AXIS, d);
      frame.position[0] = p.x; frame.position[1] = p.y; frame.position[2] = p.z;
      frame.quaternion[0] = q.x; frame.quaternion[1] = q.y; frame.quaternion[2] = q.z; frame.quaternion[3] = q.w;
    }
    const r = (v: number): string => v.toFixed(3);
    const count = runtime.update(spec, {
      t: playback.get().time, tint: sceneParticleTint(scene), visible,
      frame: () => !!bed,
      path: { path: staticPath(frame), key: `${r(p.x)},${r(p.y)},${r(p.z)},${r(q.x)},${r(q.y)},${r(q.z)}` },
      cap: particleBudget.capFor(key, MAX_ACTIVE_TOTAL),
    });
    particleBudget.report(key, count);
  }, 0.5);

  return <primitive object={runtime.group} />;
});

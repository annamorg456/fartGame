// QR7 (SPEC §43.7): the "stink lines round the head" comic extra. Every derived `smell.lines` marker of a reacting
// character plays the stink-lines effect from its head (10 cm above it) for the marker's span, at scene time, like a
// fart marker plays its cloud. Nothing renders without the extra (it is off unless a marker allows it).
import { memo, useEffect, useMemo } from 'react';
import { useDocShallow } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { hashString } from '../../animation/reactions/ladder.ts';
import type { ClipBlock, SceneEvent } from '../../animation/timeline/model.ts';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { eventSpec } from '../../particles/events.ts';
import { MAX_ACTIVE_TOTAL } from '../../particles/params.ts';
import type { PathFrame } from '../../particles/path.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { smellState } from '../smellReactions/smellReactionsOf.ts';
import { EmitterRuntime, particleBudget } from './emitterRuntime.ts';
import { boneFrame, sceneParticleTint } from './frames.ts';

const HEAD_OFFSET: [number, number, number] = [0, 0.1, 0];

export function SmellLineEmitters() {
  const flat = useDocShallow((s) => {
    const out: Array<Id | ClipBlock> = [];
    for (const [id, layers] of smellState(s.doc).byCharacter) {
      for (const b of layers.additive ?? []) if (b.clipId === 'smell.lines') out.push(id, b);
    }
    return out;
  });
  const list = useMemo(() => {
    const out: Array<{ characterId: Id; block: ClipBlock }> = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push({ characterId: flat[i] as Id, block: flat[i + 1] as ClipBlock });
    return out;
  }, [flat]);
  return <>{list.map(({ characterId, block }) => <LinesView key={block.id} characterId={characterId} block={block} />)}</>;
}

const LinesView = memo(function LinesView({ characterId, block }: { characterId: Id; block: ClipBlock }) {
  const runtime = useMemo(() => new EmitterRuntime(), []);
  const spec = useMemo(() => {
    const event: SceneEvent = {
      id: `smell-lines:${block.id}`, t: block.start, kind: 'fart', presetId: 'stink-lines', palette: 'green', sizeScale: 0.5,
      seed: hashString(block.id) % 1_000_000, duration: Math.max(0.5, block.length - 0.8),
    };
    return eventSpec(event);
  }, [block]);
  const key = `smell-lines:${block.id}`;
  useEffect(() => () => {
    runtime.dispose();
    particleBudget.report(key, 0);
  }, [runtime, key]);
  useTimedFrame('particles', () => {
    const doc = docs.store.getState().doc;
    const scene = sceneAtPlayhead();
    runtime.invalidate([block, doc.entities[characterId], doc.timeline.tracks[characterId]?.layers, doc.timeline.tracks[characterId]?.attachKeys,
      doc.timeline.tracks[characterId]?.transformKeys]);
    const t = playback.get().time;
    const visible = scene.entities[characterId]?.visible ?? false;
    const frame = (out: PathFrame): boolean => boneFrame(characterId, 'head', HEAD_OFFSET, out);
    const count = runtime.update(spec, { t, tint: sceneParticleTint(scene), visible, frame, cap: particleBudget.capFor(key, MAX_ACTIVE_TOTAL) });
    particleBudget.report(key, count);
  }, 0.5);
  return <primitive object={runtime.group} />;
});

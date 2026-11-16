// Prank effects in the viewport (SPEC §23, P4): every trigger of a prank prop plays its effect from the prop's nozzle at
// scene time: manual triggers on the prop's Events row and the cushion's derived events (§23.2, the same
// `deriveEvents` the render uses). The emission direction is the nozzle's; the spray can and the air freshener emit
// for the trigger's duration; the freshener's own mist is not pushed by its repulsor. Paths are recorded like event
// bones (P1/P2) and forgotten when the prop, its holder or seat, or the event change.
// T1 (follow-up #6): a cushion under a blanket is trapped like a fart (coverState.ts): its puffs stay below the cloth
// until the release lets the gas out.
import { memo, useEffect, useMemo } from 'react';
import { useAssets } from '../../app/assets.ts';
import { coverGas } from '../../app/coverState.ts';
import { useDoc } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { prankState } from '../../app/prankActions.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import type { SceneEvent } from '../../animation/timeline/model.ts';
import { docs } from '../../document/store.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { prankEvent } from '../../interaction/pranks/derivedEvents.ts';
import { isTriggerKind, prankDef, type PrankKind } from '../../interaction/pranks/model.ts';
import { eventSpec } from '../../particles/events.ts';
import { MAX_ACTIVE_TOTAL } from '../../particles/params.ts';
import { EmitterRuntime, particleBudget } from '../particles/emitterRuntime.ts';
import { sceneParticleTint } from '../particles/frames.ts';
import { coverVolume } from '../views/coverVolumes.ts';
import { nozzleFrame } from './prankFrames.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { useStableItems } from '../particles/stableItems.ts';

interface PrankTrigger {
  propId: Id;
  kind: PrankKind;
  event: SceneEvent;
}

/** PERF8: prank triggers exist only on prank props (the clothespin has none). */
function hasPrankProps(doc: SceneDoc): boolean {
  for (const id in doc.entities) {
    const e = doc.entities[id];
    if (e?.kind === 'prop' && e.prank && e.prank.kind !== 'clothespin') return true;
  }
  return false;
}

export function PrankEmitters() {
  // PERF8: only scenes with prank props follow the document, and unchanged triggers keep their objects (stable
  // derived prankEvent identities), so the memo'd views keep their spec during drags.
  const doc = useDoc((s) => (hasPrankProps(s.doc) ? s.doc : null));
  const registry = useAssets((s) => s.registry);
  const derived = useMemo(() => {
    void registry; // the derived events depend on the clip markers
    const out: PrankTrigger[] = [];
    if (!doc) return out;
    for (const id of doc.order) {
      const prop = doc.entities[id];
      if (prop?.kind !== 'prop' || !prop.prank || !isTriggerKind(prop.prank.kind)) continue;
      for (const event of doc.timeline.tracks[id]?.events ?? []) out.push({ propId: id, kind: prop.prank.kind, event });
    }
    for (const d of prankState(doc).derived) {
      const prop = doc.entities[d.cushionId];
      if (prop?.kind !== 'prop' || !prop.prank) continue;
      out.push({ propId: d.cushionId, kind: 'cushion', event: prankEvent(`derived:${d.id}`, d.t, prop.prank, d.seed) });
    }
    return out;
  }, [doc, registry]);
  const list = useStableItems(derived);
  return <>{list.map((x) => <PrankEventView key={x.event.id} trigger={x} />)}</>;
}

const PrankEventView = memo(function PrankEventView({ trigger }: { trigger: PrankTrigger }) {
  const { propId, kind, event } = trigger;
  const runtime = useMemo(() => new EmitterRuntime(), []);
  const spec = useMemo(() => {
    const s = eventSpec(event);
    s.params.direction = [...prankDef(kind).socket.direction];
    return s;
  }, [event, kind]);
  const key = `prank:${event.id}`;
  useEffect(() => () => {
    runtime.dispose();
    particleBudget.report(key, 0);
  }, [runtime, key]);

  useTimedFrame('particles', () => {
    const doc = docs.store.getState().doc;
    const scene = sceneAtPlayhead();
    const prop = doc.entities[propId];
    const holder = prop?.kind === 'prop' ? prop.prank?.holder?.characterId ?? null : null;
    const seat = prop?.kind === 'prop' ? prop.prank?.seat?.targetId ?? null : null;
    const tracks = holder ? doc.timeline.tracks[holder] : undefined;
    runtime.invalidate([prop, holder ? doc.entities[holder] : null, tracks?.layers, tracks?.attachKeys, tracks?.transformKeys,
      seat ? doc.entities[seat] : null, doc.timeline.tracks[propId]?.transformKeys, event]);
    const t = playback.get().time;
    const trapped = kind === 'cushion' ? coverGas(doc).trapped.get(event.id) : undefined;
    const volume = trapped ? coverVolume(trapped.blanketId) : null;
    const count = runtime.update(spec, {
      t, tint: sceneParticleTint(scene), visible: scene.entities[propId]?.visible ?? false,
      frame: (out) => nozzleFrame(propId, kind, out),
      cap: particleBudget.capFor(key, MAX_ACTIVE_TOTAL),
      repulsed: kind !== 'freshener',
      confine: trapped && volume?.ready ? { source: volume, released: t >= trapped.until ? t - trapped.until : -1 } : null,
    });
    particleBudget.report(key, count);
  }, 0.5);

  return <primitive object={runtime.group} />;
});

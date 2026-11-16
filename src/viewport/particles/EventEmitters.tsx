// Fart events in the viewport (SPEC §22.2, §22.4, P2): every marker on a character's Events row plays its preset at
// scene time from the character's bone (default the hips: pelvis, 12 cm behind and 5 cm down), whatever pose the
// character is in. The emitter path is recorded on the 30 Hz grid of the posed scene inside the event's window and
// forgotten when the character, its tracks or the event change. Events are transient: never Outliner entities.
// BL3 (§38.2): a fart whose hips are under a blanket is trapped: its particles stay below the cloth (coverState.ts,
// coverVolumes.ts) until the release lets the gas out as a burst (ReleaseEmitters).
// P5 (§22.3): a fart with the linger option on plays its lingering wisp from the same bone as the cloud thins out
// (a second runtime); a trapped fart's wisp does not draw (no wisp through the blanket).
// T3 (§36): a glowing fart (`event.glow`) is self-lit: its tint is at least the glow, so it shows and blooms in the dark.
// §37.3: a fart of a character inside a hollow prop (Sit inside, Head through hole) stays in the box (containerGas.ts,
// containerVolumes.ts). Follow-up #35: so does a fart into a box through a hole (`event.into`): the cloud is clamped
// into the inner volume from where it starts, outside by the hole. Follow-up #42: it fills the whole box, nothing
// leaks out and nothing shows past the walls (confine.ts `fill`).
// P7 (§23.8): a fart captured by a gas mask hose is squeezed into the free end's opening and fades into it after
// DRAW_IN (its wisp does not draw); GasMaskView shows the rest (puffs in the hose, gas in the windows).
import { memo, useEffect, useMemo } from 'react';
import { useDocShallow } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import type { SceneEvent } from '../../animation/timeline/model.ts';
import { docs } from '../../document/store.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { eventAttach, eventSpec, eventWispSpec } from '../../particles/events.ts';
import { glowTint } from '../../particles/palettes.ts';
import { MAX_ACTIVE_TOTAL } from '../../particles/params.ts';
import type { PathFrame } from '../../particles/path.ts';
import { EmitterRuntime, particleBudget } from './emitterRuntime.ts';
import { boneFrame, sceneParticleTint } from './frames.ts';
import { coverGas } from '../../app/coverState.ts';
import { coverVolume } from '../views/coverVolumes.ts';
import { containerSource } from '../views/containerVolumes.ts';
import { CONTAINER_LEAK, fartBoxOf, PLUGGED_LEAK } from '../../interaction/attachment/containerGas.ts';
import { useAssets } from '../../app/assets.ts';
import { gasMaskState } from '../../app/gasMaskState.ts';
import { DRAW_IN } from '../../interaction/pranks/gasMask/fill.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

/** The hose opening's volume (the end connector's local space) a captured fart is squeezed into. */
const HOSE_MOUTH = { minX: -0.03, maxX: 0.03, minZ: -0.03, maxZ: 0.045, floor: -0.03, ceiling: 0.06, leaks: [] };

/** P7: the confinement source of a fart captured by a gas mask hose (its end's opening), or null. */
function hoseOpening(doc: SceneDoc, eventId: Id): ReturnType<typeof containerSource> {
  const state = gasMaskState(doc);
  const maskId = state.byEvent.get(eventId);
  const endId = maskId ? state.masks.find((m) => m.maskId === maskId)?.endId : null;
  return endId ? containerSource(endId, HOSE_MOUTH) : null;
}

export function EventEmitters() {
  // PERF8: a flat list of (character id, event) pairs compared shallowly: the events are the document's own objects,
  // so a drag that changes no event never re-renders this list (every fart event still has its view).
  const flat = useDocShallow((s) => {
    const out: Array<Id | SceneEvent> = [];
    for (const [id, tr] of Object.entries(s.doc.timeline.tracks)) {
      if (s.doc.entities[id]?.kind !== 'character') continue;
      for (const event of tr.events ?? []) if (event.kind === 'fart') out.push(id, event);
    }
    return out;
  });
  const list = useMemo(() => {
    const out: Array<{ characterId: Id; event: SceneEvent }> = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push({ characterId: flat[i] as Id, event: flat[i + 1] as SceneEvent });
    return out;
  }, [flat]);
  return <>{list.map(({ characterId, event }) => <EventView key={event.id} characterId={characterId} event={event} />)}</>;
}

const EventView = memo(function EventView({ characterId, event }: { characterId: Id; event: SceneEvent }) {
  const runtime = useMemo(() => new EmitterRuntime(), []);
  const wisp = useMemo(() => new EmitterRuntime(), []);
  const openSpec = useMemo(() => eventSpec(event), [event]);
  // QR12: a cloud held in a box, under a blanket or drawn into a hose cannot fill the room: no volume cap.
  const heldSpec = useMemo(() => eventSpec(event, { capVolume: false }), [event]);
  const wispSpec = useMemo(() => eventWispSpec(event), [event]);
  const attach = useMemo(() => eventAttach(event), [event]);
  const key = `event:${event.id}`;
  const wispKey = `wisp:${event.id}`;
  useEffect(() => () => {
    runtime.dispose();
    wisp.dispose();
    particleBudget.report(key, 0);
    particleBudget.report(wispKey, 0);
  }, [runtime, wisp, key, wispKey]);

  // After the characters are posed (−1) and attachments placed (0), before the depth prepass (0.9).
  useTimedFrame('particles', () => {
    const doc = docs.store.getState().doc;
    const scene = sceneAtPlayhead();
    const keys = [doc.entities[characterId], doc.timeline.tracks[characterId]?.layers, doc.timeline.tracks[characterId]?.attachKeys,
      doc.timeline.tracks[characterId]?.transformKeys, event];
    runtime.invalidate(keys);
    const t = playback.get().time;
    const trapped = coverGas(doc).trapped.get(event.id);
    const volume = trapped ? coverVolume(trapped.blanketId) : null;
    const registry = useAssets.getState().registry;
    const container = trapped || !registry ? null : fartBoxOf(doc, characterId, event, (id) => registry.get(id));
    const boxed = container ? containerSource(container.propId, container.volume, container.plugged ? PLUGGED_LEAK : CONTAINER_LEAK, true) : null;
    // P7 (§23.8): a fart captured by a gas mask hose is drawn into the free end's opening and fades into it.
    const hose = trapped || boxed ? null : hoseOpening(doc, event.id);
    const spec = trapped || boxed || hose ? heldSpec : openSpec;
    const tint = glowTint(sceneParticleTint(scene), event.glow);
    const visible = scene.entities[characterId]?.visible ?? false;
    const frame = (out: PathFrame): boolean => boneFrame(characterId, attach.bone, attach.offset, out);
    const count = runtime.update(spec, {
      t, tint, visible, frame, cap: particleBudget.capFor(key, MAX_ACTIVE_TOTAL),
      confine: trapped && volume?.ready ? { source: volume, released: t >= trapped.until ? t - trapped.until : -1 }
        : boxed ? { source: boxed, released: -1, fillTime: event.fillTime }
          : hose ? { source: hose, released: t >= event.t + DRAW_IN ? t - event.t - DRAW_IN : -1 } : null,
    });
    particleBudget.report(key, count);
    if (wispSpec) {
      wisp.invalidate(keys);
      // Follow-up #37: no free wisp for a fart that fills a box either (it drifted out round the room). Follow-up #65:
      // except one that fills it slowly (`fillTime`, the walk-in closet): the stream of stink rises off her in it.
      const inBox = boxed !== null && event.fillTime === undefined;
      const n = wisp.update(wispSpec, { t, tint, visible: visible && !trapped && !hose && !inBox, frame, cap: particleBudget.capFor(wispKey, MAX_ACTIVE_TOTAL) });
      particleBudget.report(wispKey, n);
    } else wisp.dispose();
  }, 0.5);

  return (
    <>
      <primitive object={runtime.group} />
      <primitive object={wisp.group} />
    </>
  );
});

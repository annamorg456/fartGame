// One character in the viewport (SPEC §4.5, §5.7): builds the CharacterRuntime once per sex, re-applies body and head
// on every document change (sync, so slider drags are instant), swaps hair and clothes asynchronously (B7: the whole
// outfit swaps once its garments are loaded), and drives the pose (B9: the Pose tab clip on the shared scene clock,
// look-at at a point, another character's eyes or the camera) and the idle blinks. The previous runtime stays mounted
// until the new one is ready (no flashes). Clicking selects; the gizmo moves on the floor and turns around Y.
// ATT1: an attached character is placed by AttachmentSync (after this view posed it) and its gizmo edits the placement.
// B10: dragging a free-standing character over furniture highlights the free anchors and snaps on drop.
// ANIME1 (SPEC §46.1): renders, host steps and Final idle pose on the 'scene' clock (a pure function of t); a new render
// session first drops what the page's earlier frames left in the character's caches.
import { type ThreeEvent } from '@react-three/fiber';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Group, Vector3 } from 'three';
import { cancelCharacterDrag, dropCharacterDrag, updateCharacterDrag } from '../../app/stackActions.ts';
import { useAssets } from '../../app/assets.ts';
import { editor, useDoc, useEditor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { CharacterBuilder, type CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { ImportedCharacterRuntime } from '../../character/imported/ImportedRuntime.ts';
import { docs } from '../../document/store.ts';
import { seedFromId } from '../../character/head/blink.ts';
import { SKIN_LEGACY } from '../../character/materials/skin.ts';
import { wantsCloseUp } from '../../character/materials/skinDetail.ts';
import { DEFAULT_BODY_PARAMS } from '../../document/factory.ts';
import { withFallBlocks } from '../../stacking/collapse.ts';
import { withMaskReactions } from '../../interaction/pranks/gasMask/reactions.ts';
import { useMaskReactions } from '../pranks/maskReactions.ts';
import { boxSmellOf } from '../pranks/boxSmell.ts';
import { withTransitionBlocks } from '../../animation/polish/transitions.ts';
import { faceDetailOf } from '../../character/head/faceDetail.ts';
import { polishOf } from '../../animation/polish/settings.ts';
import { transitionsOf } from '../polish/transitionsOf.ts';
import { clipLength } from '../../audio/clips.ts';
import { talkLinesFor, useVoiceEnvelopes } from '../../app/voiceActions.ts';
import { useLibraryTalkLines } from '../../app/voiceTalk.ts';
import type { Id, ImportedFile } from '../../document/types.ts';
import { openContextMenu } from '../contextMenu/ViewportContextMenu.tsx';
import { Gizmo } from '../Gizmo.tsx';
import { AttachmentGizmo } from '../gizmo/AttachmentGizmo.tsx';
import { currentQualitySettings } from '../lighting/quality.ts';
import { activeRenderProfile, type RenderProfile } from '../../quality/index.ts';
import { characterClocks } from './characterClocks.ts';
import { applyTransform, registerRoot } from '../objects.ts';
import { SelectionBox } from '../SelectionBox.tsx';
import { characterRuntimes } from './characterRuntimes.ts';
import { applyPlayheadInputs } from './playheadInputs.ts';
import { capsuleRaycast } from '../picking/capsulePick.ts';
import { characterStats } from './characterStats.ts';
import { outfitPending } from './outfitPending.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { usePlayedBlocks } from '../fit/usePlayedBlocks.ts';
import { requestFrame } from '../frames/activity.ts';
import { withFidgets } from '../../animation/life/pool.ts';
import { applyHandReach } from '../../animation/reach/apply.ts';
import { withPerformances } from '../../animation/fartPerformance/blocks.ts';
import { performanceBlocksById, performanceLayers, performancesOf } from '../fartPerformance/performancesOf.ts';
import { withSmell } from '../../animation/reactions/smellBlocks.ts';
import { smellLayersOf } from '../smellReactions/smellReactionsOf.ts';
import { characterLife, fidgetLayers, lifeBlocks, speakersOf, withGatedTalkGestures } from '../life/lifePlan.ts';
import type { ScheduledFidget } from '../../animation/life/pool.ts';

const CLICK_TOLERANCE = 2;

export const CharacterView = memo(function CharacterView({ id }: { id: Id }) {
  const raw = useDoc((s) => s.doc.entities[id]);
  const entity = raw?.kind === 'character' ? raw : undefined;
  const selected = useEditor((s) => s.selection.includes(id));
  const single = useEditor((s) => s.selection.length === 1);
  const tool = useEditor((s) => s.tool);
  const registry = useAssets((s) => s.registry);
  const group = useRef<Group>(null);
  const [runtime, setRuntime] = useState<CharacterRuntime | null>(null);
  const [failed, setFailed] = useState(false);
  const sex = entity?.source.sex;
  // B17: an imported humanoid rebuilds when its model's bone mapping changes.
  const importId = entity?.source.type === 'imported' ? entity.source.importId : null;
  const mapKey = useDoc((s) => (importId ? humanoidKey(s.doc.imports?.[importId]) : ''));

  useEffect(() => {
    if (!sex || !registry) return;
    let alive = true;
    let built: CharacterRuntime | null = null;
    const file = importId ? docs.store.getState().doc.imports?.[importId] : undefined;
    // Built with the neutral body; the layout effect below applies the entity's body before the first frame.
    const building: Promise<CharacterRuntime> = importId
      ? (file ? ImportedCharacterRuntime.build(file, sex, { assets: registry, blinkSeed: seedFromId(id) }) : Promise.reject(new Error('The imported model is missing')))
      : CharacterBuilder.build({ source: { type: 'builtin', sex }, body: DEFAULT_BODY_PARAMS }, { assets: registry, blinkSeed: seedFromId(id) });
    building.then(
      async (next) => {
        if (!alive) {
          next.dispose();
          return;
        }
        built = next;
        next.tag(id);
        next.onChange = () => {
          characterStats.set(id, { triangles: next.triangles, heightM: next.height });
          // PERF5: a rebuilt part (garment, hair, clip) shows on the next demand frame.
          requestFrame();
        };
        next.onPending = (ids) => outfitPending.set(id, ids);
        // A new character appears dressed and with its hair, never underlayer-only or bald for a frame.
        const current = sceneAtPlayhead().entities[id];
        if (current?.kind === 'character') {
          await Promise.all([
            next.applyOutfit(current.outfit), next.applyUnderlayer(current.underlayer), next.applyHair(current.hair), next.applyPose(current.pose),
          ]);
        }
        if (!alive) return;
        setRuntime(next);
        setFailed(false);
      },
      (error: unknown) => {
        console.warn(`Could not build character ${id}`, error);
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
      if (built) characterRuntimes.set(id, null);
      built?.dispose();
      characterStats.remove(id);
      outfitPending.set(id, []);
    };
  }, [sex, registry, id, importId, mapKey]);

  useLayoutEffect(() => {
    if (runtime && entity) runtime.applyBody(entity.body);
  }, [runtime, entity?.body]); // eslint-disable-line react-hooks/exhaustive-deps
  // PERF8: the measured height reaches the panel after paint (no second synchronous render inside the commit).
  useEffect(() => {
    if (runtime && entity) characterStats.set(id, { triangles: runtime.triangles, heightM: runtime.height });
  }, [runtime, entity?.body, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // PERF8: head and hair apart, so a face slider does not re-apply the hair every tick.
  useLayoutEffect(() => {
    if (runtime && entity) runtime.applyHead(entity.head);
  }, [runtime, entity?.head]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (runtime && entity) void runtime.applyHair(entity.hair);
  }, [runtime, entity?.hair]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (runtime && entity) void runtime.applyOutfit(entity.outfit);
  }, [runtime, entity?.outfit]); // eslint-disable-line react-hooks/exhaustive-deps
  // SWIM2: underlayer styles (the new piece swaps in when loaded) and looks.
  useLayoutEffect(() => {
    if (runtime && entity) void runtime.applyUnderlayer(entity.underlayer);
  }, [runtime, entity?.underlayer]); // eslint-disable-line react-hooks/exhaustive-deps

  // B14: the pose at the playhead (an attachment step key can change the clip; the frame loop follows it).
  const appliedClip = useRef('');
  useLayoutEffect(() => {
    if (!runtime || !entity) return;
    const shown = sceneAtPlayhead().entities[id];
    const pose = shown?.kind === 'character' ? shown.pose : entity.pose;
    appliedClip.current = pose.clipId;
    void runtime.applyPose(pose);
  }, [runtime, entity?.pose]); // eslint-disable-line react-hooks/exhaustive-deps

  // B14: clip blocks of the character's layer rows (SPEC §26.1, §30). S4: plus a derived Base block per collapse fall
  // (the fallen pose blends in as a timeline crossfade, a pure function of t).
  const layerBlocks = useDoc((s) => s.doc.timeline.tracks[id]?.layers);
  const stackEvents = useDoc((s) => s.doc.timeline.tracks[id]?.stackEvents);
  // V1: voice lines move the mouth and nod the head; "gesture while talking" adds derived upper blocks.
  const voice = useDoc((s) => s.doc.timeline.tracks[id]?.voice);
  const imports = useDoc((s) => s.doc.imports);
  const envelopes = useVoiceEnvelopes((s) => s.version);
  // P7 (§23.8): a gas mask wearer's derived reactions (wide eyes, squint, a cough on taking it off).
  const maskReactions = useMaskReactions(id);
  // Follow-up #33 (§37.3): a fart in the prank box this character is in squeezes its eyes shut.
  const boxSmell = useDoc((s) => boxSmellOf(s.doc, id));
  // QR3 (§43.3): derived transition blocks at attach key changes (sit down, stand up, …).
  const transitions = useDoc((s) => transitionsOf(s.doc, id));
  // QR6 (§43.6): the fart performances (derived body, gesture and face blocks per fart marker).
  const performances = useDoc((s) => performancesOf(s.doc, id));
  const perfLayers = useMemo(() => performanceLayers(performances), [performances]);
  // QR7 (§43.7): the exposure reactions (derived from where each reacting fart's cloud goes).
  const smell = useDoc((s) => smellLayersOf(s.doc, id));
  // Follow-up #44: talk gestures keep off lying, crouch-inside and boxed spans (they read the attach keys and pose clip).
  const attachKeys = useDoc((s) => s.doc.timeline.tracks[id]?.attachKeys);
  const poseClip = entity?.pose.clipId;
  const derived = useMemo(() => withSmell(withPerformances(withMaskReactions(withMaskReactions(withGatedTalkGestures(docs.store.getState().doc, id,
    withTransitionBlocks(withFallBlocks(layerBlocks, stackEvents), transitions), voice, (clip) => clipLength(clip, imports)), maskReactions), boxSmell), perfLayers), smell),
  [layerBlocks, stackEvents, transitions, voice, imports, maskReactions, boxSmell, perfLayers, smell, attachKeys, poseClip, registry]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (perfLayers) performanceBlocksById.set(id, perfLayers);
    else performanceBlocksById.delete(id);
    return () => {
      performanceBlocksById.delete(id);
    };
  }, [id, perfLayers]);
  useLayoutEffect(() => {
    runtime?.setFartTargets(targetRoot);
  }, [runtime]);
  // QR4 (§43.4): the life plan (busy spans, moods, speakers) and the fidget blocks, after every other derived block.
  const speakers = useDoc((s) => speakersOf(s.doc, id));
  const duration = useDoc((s) => s.doc.timeline.duration);
  const lifeSettings = entity?.life;
  const lifePose = entity?.pose;
  const lifeBody = entity?.body;
  const life = useMemo(() => (entity ? characterLife(docs.store.getState().doc, entity, derived, speakers) : null),
    [lifeSettings, lifePose, lifeBody, derived, speakers, attachKeys, duration, registry]); // eslint-disable-line react-hooks/exhaustive-deps
  // The same fidget array while the schedule is unchanged (a new one re-measures the runtime's blocks).
  const fidgetKey = (life?.fidgets ?? NO_FIDGETS).map((f) => `${f.id}:${f.clipId}:${f.length}`).join('|');
  const fidgets = useMemo(() => life?.fidgets ?? NO_FIDGETS, [fidgetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocks = useMemo(() => withFidgets(derived, fidgets), [derived, fidgets]);
  // Follow-up #44: the Fit layer fades under every block played here, each arm under the clips that move it.
  usePlayedBlocks(id, blocks ?? undefined, sex, registry);
  useEffect(() => {
    lifeBlocks.set(id, fidgetLayers(fidgets));
    return () => {
      lifeBlocks.delete(id);
    };
  }, [id, fidgets]);
  useLayoutEffect(() => {
    if (runtime && life) runtime.setLife(life.settings, life.plan, speakerEyes);
  }, [runtime, life]);
  const fps = useDoc((s) => s.doc.timeline.fps);
  // QR3: Motion polish (inertial blends, anticipation, overlap, posture) before the blocks are measured.
  const polish = entity?.polish;
  useLayoutEffect(() => {
    if (runtime) runtime.setPolish(polishOf({ polish }));
  }, [runtime, polish]);
  useLayoutEffect(() => {
    runtime?.setTimeline(blocks, fps);
  }, [runtime, blocks, fps]);
  // QR5 (§43.5): Face detail (intensity, asymmetry, accompaniment, micro-expressions, mouth shapes).
  const faceDetail = entity?.faceDetail;
  useLayoutEffect(() => {
    runtime?.setFaceDetail(faceDetailOf({ faceDetail }));
  }, [runtime, faceDetail]);
  // Follow-up #38: recorded voice sounds (automatic reactions, library sounds on the Voice row) move the mouth too.
  const libraryTalk = useLibraryTalkLines(id);
  const talk = useMemo(() => [...talkLinesFor(voice, imports), ...libraryTalk], [voice, imports, envelopes, libraryTalk]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    runtime?.setTalk(talk);
  }, [runtime, talk]);

  // SKIN1: the Events row (a fart briefly flushes the cheeks, SPEC §39.1).
  const events = useDoc((s) => s.doc.timeline.tracks[id]?.events);
  useLayoutEffect(() => {
    runtime?.setEvents(events);
  }, [runtime, events]);

  useEffect(() => {
    if (!runtime) return;
    characterRuntimes.set(id, runtime);
    return () => characterRuntimes.set(id, null);
  }, [runtime, id]);

  useLayoutEffect(() => {
    // Attached characters are placed every frame by AttachmentSync.
    if (group.current && entity && !entity.attachment) applyTransform(group.current, entity.transform);
  }, [entity]);

  useEffect(() => {
    registerRoot(id, group.current);
    return () => registerRoot(id, null);
  }, [id]);

  // PERF8: viewport clicks pick the character by its proxy capsules (no CPU raycast of the skinned meshes).
  useEffect(() => {
    const g = group.current;
    if (g) g.raycast = capsuleRaycast(() => characterRuntimes.get(id)?.proxy.capsules() ?? null);
  }, [id]);

  const look = useRef(new Vector3());
  const eye = useRef(new Vector3());
  // ANIME1: the render session this runtime was last resynced for.
  const resynced = useRef<RenderProfile | null>(null);
  useEffect(() => () => characterClocks.set(id, null), [id]);
  useTimedFrame('characters', (state, dt) => {
    if (!runtime) return;
    // B14: scene time is the playhead (paused = frozen, so scrubbing shows the same pose every time).
    const scene = sceneAtPlayhead();
    const shown = scene.entities[id];
    if (shown?.kind === 'character' && shown.pose.clipId !== appliedClip.current) {
      appliedClip.current = shown.pose.clipId;
      void runtime.applyPose(shown.pose);
    }
    const target = shown?.kind === 'character' ? lookTarget(shown.pose.lookAt, state.camera.position, look.current) : null;
    // SKIN1, FLESH1/2, HAIR1, QR9, S3, follow-up #44, ANQ3, QR2: the runtime's inputs at the playhead (playheadInputs.ts);
    // SKIN1: the close-up face texture in Final or near the camera.
    if (shown?.kind === 'character') applyPlayheadInputs(runtime, id, shown, scene, docs.store.getState().doc, playback.get().time);
    const profile = currentQualitySettings();
    const near = runtime.eyePosition(eye.current).distanceTo(state.camera.position);
    runtime.setCloseUp(SKIN_LEGACY.value < 0.5 && wantsCloseUp(profile.mode === 'final', near));
    // PERF5/PERF7: the interaction tier freezes the spring windows, Preview and Solid refine them progressively and
    // skip unchanged characters; never inside a host's steps (renders, scans, cloth recording own the loop with
    // 'never' and need the exact windows and a full pose every step).
    const host = state.frameloop === 'never';
    runtime.setSpringMode(host ? 'exact' : profile.springs);
    runtime.setSkipUnchanged(!host && profile.poseSkipUnchanged);
    // ANIME1 (SPEC §46.1): host steps (renders, contact scans, cloth recording) and Final idle pose from scene time
    // alone; the editor's Pose-tab swaps crossfade on the frame clock ('live').
    const clock = host ? 'scene' : profile.characterClock;
    runtime.setClock(clock);
    characterClocks.set(id, clock);
    const session = activeRenderProfile();
    if (session && session !== resynced.current) {
      resynced.current = session;
      runtime.resync();
    }
    // C3: idle motion slows with slow-mo and stops in a freeze.
    runtime.update(clock === 'scene' ? 0 : Math.min(dt, 0.1) * playback.sceneRate(), playback.get().time, target);
    // Follow-up #44 (SPEC §48): the playing clips' hand contacts kept on this base and body (before the Fit).
    if (shown?.kind === 'character') applyHandReach(runtime, shown.body);
    // PERF5: a crossfade or a clip load still running keeps the demand loop drawing (PERF7: so does a spring window
    // that is still refining).
    if (!runtime.isSettled() || runtime.springsPending) requestFrame();
  }, -1);

  if (!entity) return null;

  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    if (e.delta > CLICK_TOLERANCE || editor.get().pick) return;
    if (e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey) editor.toggleSelected(id);
    else editor.select([id]);
  };

  // Characters stand on the floor and turn around their vertical axis; height is a body slider, not a scale.
  const mode = tool === 'select' || tool === 'scale' ? null : tool;
  const showGizmo = selected && single && !entity.locked && entity.visible && mode !== null;
  const attached = entity.attachment !== null;

  return (
    <>
      <group ref={group} name={entity.name} userData={{ entityId: id }} visible={entity.visible}
        onClick={entity.locked || !entity.visible ? undefined : onClick}
        onContextMenu={entity.locked || !entity.visible ? undefined : (e) => openContextMenu(e, id, 'character')}>
        {runtime && <primitive object={runtime.root} />}
        {failed && <MissingCharacter />}
      </group>
      {selected && entity.visible && <SelectionBox target={group} />}
      {showGizmo && mode && attached && <AttachmentGizmo id={id} mode={mode} />}
      {showGizmo && mode && !attached && <Gizmo id={id} target={group} mode={mode} axes={mode === 'translate' ? 'xz' : 'y'}
        {...(mode === 'translate' ? snapHooks(id) : {})} />}
    </>
  );
});

const hookCache = new Map<Id, { onDragMove: () => void; onDrop: () => void; onDragCancel: () => void }>();

/**
 * B10 (SPEC §8.2): dragging a free-standing character highlights nearby free anchors; dropping on the hot one snaps.
 * S1 (§29.2): stack anchors on other characters first.
 */
function snapHooks(id: Id): { onDragMove: () => void; onDrop: () => void; onDragCancel: () => void } {
  let hooks = hookCache.get(id);
  if (!hooks) {
    hooks = { onDragMove: () => updateCharacterDrag(id), onDrop: () => void dropCharacterDrag(id), onDragCancel: cancelCharacterDrag };
    hookCache.set(id, hooks);
  }
  return hooks;
}

const NO_FIDGETS: ScheduledFidget[] = [];

/** QR4: another character's eyes (the speaker look). */
function speakerEyes(other: Id, out: Vector3): Vector3 | null {
  return characterRuntimes.get(other)?.eyePosition(out) ?? null;
}

/** QR6: where a Blame or waft target is (its eyes; the performance turns toward it). */
function targetRoot(other: Id, out: Vector3): Vector3 | null {
  return characterRuntimes.get(other)?.eyePosition(out) ?? null;
}

/** World point the head turns to (SPEC §7.4), or null for none or a missing target. */
function lookTarget(lookAt: { mode: string; point: readonly number[] | null; targetId: Id | null }, camera: Vector3, out: Vector3): Vector3 | null {
  if (lookAt.mode === 'camera') return out.copy(camera);
  if (lookAt.mode === 'point' && lookAt.point) return out.set(lookAt.point[0] ?? 0, lookAt.point[1] ?? 0, lookAt.point[2] ?? 0);
  if (lookAt.mode === 'character' && lookAt.targetId) {
    const other = characterRuntimes.get(lookAt.targetId);
    return other ? other.eyePosition(out) : null;
  }
  return null;
}

/** B17: what an imported character's runtime depends on in its model record (the bone mapping). */
function humanoidKey(file: ImportedFile | undefined): string {
  const humanoid = file?.model?.humanoid;
  return humanoid ? JSON.stringify(humanoid.map) : 'none';
}

/** Stand-in for a character whose body failed to load, so it can still be selected and deleted. */
function MissingCharacter() {
  return (
    <mesh position={[0, 0.85, 0]}>
      <capsuleGeometry args={[0.2, 1.3, 4, 12]} />
      <meshStandardMaterial color="#ff6b6b" wireframe />
    </mesh>
  );
}

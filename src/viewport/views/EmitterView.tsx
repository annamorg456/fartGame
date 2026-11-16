// One particle emitter in the viewport (SPEC §22.1–§22.2, P1). Its effect (puffs, stink lines; room fog adds the scene
// fog in ParticleFog) is drawn at the scene root in world space from the emitter at the playhead: keyed params are
// sampled, world emitters follow their (keyed) transform, bone and prop emitters the posed scene (recorded on the 30 Hz
// grid). The icon (a small cloud with its emission axis) is the clickable handle; it hides in renders.
import type { EmitterSpec } from '../../particles/params.ts';
import { isNeutralShape, ROOM_FLOOR_Y, shapeParams } from '../../particles/shape.ts';
import { type ThreeEvent } from '@react-three/fiber';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { BufferGeometry, Float32BufferAttribute, type Group } from 'three';
import { editor, useDoc, useEditor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { docs } from '../../document/store.ts';
import type { EmitterEntity, Id } from '../../document/types.ts';
import { MAX_ACTIVE_TOTAL, type Vec3 } from '../../particles/params.ts';
import { createFrame } from '../../particles/path.ts';
import { captureState } from '../capture.ts';
import { openContextMenu } from '../contextMenu/ViewportContextMenu.tsx';
import { Gizmo } from '../Gizmo.tsx';
import { useLightHelpers } from '../lights/LightHelper.tsx';
import { currentQualitySettings } from '../lighting/quality.ts';
import { applyTransform, registerRoot } from '../objects.ts';
import { EmitterRuntime, particleBudget } from '../particles/emitterRuntime.ts';
import { attachFrame, sceneParticleTint, worldPath } from '../particles/frames.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

const CLICK_TOLERANCE = 2;
const COLORS = { idle: '#9fd36a', selected: '#7c9cff', hidden: '#7b8190' } as const;
const noRaycast = (): void => undefined;
const frame = createFrame();

function iconLines(direction: Vec3): BufferGeometry {
  const p: number[] = [];
  const r = 0.09;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const b = ((i + 1) / 20) * Math.PI * 2;
    p.push(Math.cos(a) * r, Math.sin(a) * r, 0, Math.cos(b) * r, Math.sin(b) * r, 0);
    p.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(b) * r, 0, Math.sin(b) * r);
  }
  const len = Math.hypot(...direction) || 1;
  p.push(0, 0, 0, (direction[0] / len) * 0.35, (direction[1] / len) * 0.35, (direction[2] / len) * 0.35);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(p, 3));
  return g;
}

export const EmitterView = memo(function EmitterView({ id }: { id: Id }) {
  const raw = useDoc((s) => s.doc.entities[id]);
  const entity = raw?.kind === 'emitter' ? raw : undefined;
  const selected = useEditor((s) => s.selection.includes(id));
  const single = useEditor((s) => s.selection.length === 1);
  const tool = useEditor((s) => s.tool);
  const base = useRef<Group>(null);
  const helper = useRef<Group>(null);
  const runtime = useMemo(() => new EmitterRuntime(), []);
  const direction = entity?.params.direction;
  const icon = useMemo(() => iconLines(direction ?? [0, 1, 0]), [direction]);

  useEffect(() => () => {
    runtime.dispose();
    particleBudget.report(id, 0);
  }, [runtime, id]);
  useEffect(() => () => icon.dispose(), [icon]);

  useLayoutEffect(() => {
    if (base.current && entity?.attach.type === 'world') applyTransform(base.current, { ...entity.transform, scale: [1, 1, 1] });
  }, [entity]);

  useEffect(() => {
    registerRoot(id, base.current);
    return () => registerRoot(id, null);
  }, [id]);

  // After the characters are posed (−1) and attachments placed (0), before the depth prepass (0.9) and the render.
  useTimedFrame('particles', () => {
    const scene = sceneAtPlayhead();
    const e = scene.entities[id];
    if (e?.kind !== 'emitter') return;
    const doc = docs.store.getState().doc;
    const t = playback.get().time;
    const a = e.attach;
    const owner = a.type === 'bone' ? a.characterId : a.type === 'prop' ? a.propId : null;
    // The recorded path depends on the owner (pose, body, tracks) and the attachment only.
    const own = doc.entities[id];
    if (owner) runtime.invalidate([doc.entities[owner], doc.timeline.tracks[owner], own?.kind === 'emitter' ? own.attach : null]);
    const ownerVisible = owner ? scene.entities[owner]?.visible ?? false : true;
    const count = runtime.update(emitterSpec(e), {
      t, tint: sceneParticleTint(scene), visible: e.visible && ownerVisible,
      frame: (out) => attachFrame(a, e.transform, out),
      path: a.type === 'world' ? worldPath(doc, e) : undefined,
      cap: particleBudget.capFor(id, MAX_ACTIVE_TOTAL),
    });
    particleBudget.report(id, count);
    const group = base.current;
    if (group && a.type !== 'world' && attachFrame(a, e.transform, frame)) {
      group.position.set(...frame.position);
      group.quaternion.set(...frame.quaternion);
      group.updateMatrixWorld();
    }
    if (helper.current) {
      helper.current.visible = captureState.pending === 0 && !useLightHelpers.getState().hidden && currentQualitySettings().helpers;
    }
  }, 0.5);

  if (!entity) return null;

  const clickable = !entity.locked && entity.visible;
  const onClick = (ev: ThreeEvent<MouseEvent>): void => {
    ev.stopPropagation();
    if (ev.delta > CLICK_TOLERANCE || editor.get().pick) return;
    if (ev.nativeEvent.shiftKey || ev.nativeEvent.ctrlKey || ev.nativeEvent.metaKey) editor.toggleSelected(id);
    else editor.select([id]);
  };
  const color = selected ? COLORS.selected : entity.visible ? COLORS.idle : COLORS.hidden;
  const mode = tool === 'translate' || tool === 'rotate' ? tool : null;
  const showGizmo = selected && single && clickable && mode !== null && entity.attach.type === 'world';

  return (
    <>
      <primitive object={runtime.group} />
      <group ref={base} name={entity.name} userData={{ entityId: id, ssStyleRole: 'particle' }}>
        <group ref={helper} visible={entity.visible}>
          <lineSegments geometry={icon} raycast={noRaycast} renderOrder={10}>
            <lineBasicMaterial color={color} toneMapped={false} transparent opacity={0.9} depthTest={false} />
          </lineSegments>
          <mesh onClick={clickable ? onClick : undefined}
            onContextMenu={clickable ? (ev) => openContextMenu(ev, id, 'emitter') : undefined}>
            <sphereGeometry args={[0.05, 12, 8]} />
            <meshBasicMaterial color={color} toneMapped={false} />
          </mesh>
        </group>
      </group>
      {showGizmo && mode && <Gizmo id={id} target={base} mode={mode} />}
    </>
  );
});

/** The engine's view of an emitter entity (size 1 unless its P6 shape sets one; the shape applies on top). */
export function emitterSpec(e: EmitterEntity): EmitterSpec {
  if (!e.shape) return { params: e.params, mode: e.mode, start: e.start, seed: e.seed, sizeScale: 1 };
  const shaped = shapeParams({ params: e.params, mode: e.mode }, undefined, e.shape);
  const spec: EmitterSpec = { params: shaped.params, mode: shaped.mode, start: e.start, seed: e.seed, sizeScale: shaped.sizeScale };
  if (shaped.colors) spec.colors = shaped.colors;
  if (shaped.intensity !== undefined) spec.intensity = shaped.intensity;
  if (!isNeutralShape(e.shape)) spec.floor = ROOM_FLOOR_Y;
  return spec;
}

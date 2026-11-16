// Gizmo of an attached character (SPEC §33.2). The handles sit on a proxy at the seat point: in attachment space the
// Move arrows follow the attach frame's axes and edit `offset`, the Rotate rings follow the placed orientation and edit
// yaw/pitch/roll; in world space the handles follow world axes and the drag is converted into the attach frame.
// Unlimited in every direction. One drag = one history entry; Escape cancels.
import { TransformControls } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { type Matrix4, Object3D, Vector3 } from 'three';
import { useEditor } from '../../app/editorStore.ts';
import { setPlacement } from '../../document/commands/attachment.ts';
import { docs } from '../../document/store.ts';
import { interaction } from '../../quality/index.ts';
import type { Id } from '../../document/types.ts';
import { offsetFromPivot, pivotWorld, placementQuaternion, rotationFromWorld } from '../../interaction/attachment/resolve.ts';
import { SNAP } from '../Gizmo.tsx';
import { gizmo } from '../objects.ts';
import { attachmentSpaceOf, docCharacter } from './attachmentSpace.ts';

type Mode = 'translate' | 'rotate';

const LABELS: Record<Mode, string> = { translate: 'Move placement', rotate: 'Rotate placement' };

interface ControlsState {
  axis: string | null;
  dragging: boolean;
}

/** Puts the proxy on the seat point with the attach frame's (Move) or the placed (Rotate) orientation. */
function placeProxy(proxy: Object3D, id: Id, mode: Mode): Matrix4 | null {
  const entity = docCharacter(docs.store.getState().doc, id);
  const attachment = entity?.attachment;
  if (!attachment) return null;
  const space = attachmentSpaceOf(attachment, entity);
  if (!space) return null;
  pivotWorld(space, attachment.offset, proxy.position);
  space.decompose(new Vector3(), proxy.quaternion, new Vector3());
  if (mode === 'rotate') proxy.quaternion.multiply(placementQuaternion(attachment.rotationDeg));
  proxy.scale.set(1, 1, 1);
  proxy.updateMatrixWorld(true);
  return space;
}

export function AttachmentGizmo({ id, mode }: { id: Id; mode: Mode }) {
  const snap = useEditor((s) => s.snap);
  const space = useEditor((s) => s.gizmoSpace);
  const proxy = useMemo(() => {
    const o = new Object3D();
    o.name = 'attachment-gizmo-pivot';
    return o;
  }, []);
  const drag = useRef<{ cancelled: boolean; space: Matrix4 } | null>(null);

  useFrame(() => {
    if (!drag.current) placeProxy(proxy, id, mode);
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !drag.current || drag.current.cancelled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      drag.current.cancelled = true;
      docs.transaction.cancel();
      placeProxy(proxy, id, mode);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (drag.current && !drag.current.cancelled) docs.transaction.commit();
      drag.current = null;
      gizmo.hot = false;
      interaction.end('gizmo');
    };
  }, [id, mode, proxy]);

  return (
    <>
      <primitive object={proxy} />
      <TransformControls
        object={proxy}
        mode={mode}
        space={space === 'world' ? 'world' : 'local'}
        size={0.9}
        translationSnap={snap ? SNAP.translate : null}
        rotationSnap={snap ? (SNAP.rotateDeg * Math.PI) / 180 : null}
        onChange={(e) => {
          const controls = (e as { target?: ControlsState } | undefined)?.target;
          if (controls) gizmo.hot = controls.axis !== null || controls.dragging;
        }}
        onMouseDown={() => {
          const frame = placeProxy(proxy, id, mode);
          if (!frame) return;
          drag.current = { cancelled: false, space: frame };
          gizmo.hot = true;
          docs.transaction.begin(LABELS[mode], `placement-gizmo:${id}`);
        }}
        onObjectChange={() => {
          const d = drag.current;
          if (!d) return;
          interaction.begin('gizmo');
          if (d.cancelled) {
            placeProxy(proxy, id, mode);
            return;
          }
          const attachment = docCharacter(docs.store.getState().doc, id)?.attachment;
          if (!attachment) return;
          if (mode === 'translate') {
            const [x, y, z] = offsetFromPivot(d.space, proxy.position);
            docs.dispatch(setPlacement, { ids: [id], patch: { x, y, z } });
          } else {
            const r = rotationFromWorld(d.space, proxy.quaternion, attachment.rotationDeg);
            docs.dispatch(setPlacement, { ids: [id], patch: { yaw: r.yaw, pitch: r.pitch, roll: r.roll } });
          }
        }}
        onMouseUp={() => {
          if (drag.current && !drag.current.cancelled) docs.transaction.commit();
          drag.current = null;
          interaction.end('gizmo');
        }}
      />
    </>
  );
}

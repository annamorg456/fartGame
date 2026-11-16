// Move/rotate/scale gizmo on a single selected entity (SPEC §4.4, §11.1). One drag = one history entry:
// begin a transaction on mouse-down, dispatch live transforms while dragging, commit on mouse-up.
// Escape during a drag cancels it and snaps the object back. B10: optional drag hooks (furniture snapping): onDragMove
// after every live transform, onDrop inside the transaction before it commits (so a snap undoes with the move).
// B12: with `floorSnap`, moved props land on the floor or a furniture top (SPEC §11.1): horizontal drags climb onto
// surfaces while dragging, vertical drags drop onto what is below on release.
// PERF8: the live transform (and onDragMove) is dispatched at most once per frame (frameCoalescer); release flushes.
import { TransformControls } from '@react-three/drei';
import { type RefObject, useEffect, useRef } from 'react';
import type { Object3D } from 'three';
import { editor, useEditor } from '../app/editorStore.ts';
import { playback } from '../app/playback.ts';
import { setTransform } from '../document/commands/entities.ts';
import { docs } from '../document/store.ts';
import { interaction } from '../quality/index.ts';
import { coalesceFrame, dropFrameWork, flushFrameWork } from '../ui/frameCoalescer.ts';
import type { Id } from '../document/types.ts';
import { supportUnder, worldBounds } from './floorSnap/floorSnap.ts';
import { isVerticalDrag, maxSupportY } from './floorSnap/support.ts';
import { applyTransform, gizmo, readTransform } from './objects.ts';

type Mode = 'translate' | 'rotate' | 'scale';

const LABELS: Record<Mode, string> = { translate: 'Move', rotate: 'Rotate', scale: 'Scale' };
export const SNAP = { translate: 0.1, rotateDeg: 15, scale: 0.1 } as const;

interface ControlsState {
  axis: string | null;
  dragging: boolean;
}

interface GizmoProps {
  id: Id;
  target: RefObject<Object3D | null>;
  mode: Mode;
  /** Restricts the handles: 'xz' = move on the floor only, 'y' = turn around the vertical axis only (characters). */
  axes?: 'xz' | 'y';
  onDragMove?: () => void;
  onDrop?: () => void;
  onDragCancel?: () => void;
  /** B12: land the object on the floor or a furniture top when moved (if the toolbar's floor snap is on). */
  floorSnap?: boolean;
}

/** Lands a moved object on the surface under it (B12 floor snap). Returns true when it moved. */
export function landObject(id: Id, object: Object3D, vertical: boolean): boolean {
  const bottom = worldBounds(object).min.y;
  const { support } = supportUnder(object, maxSupportY(bottom, vertical), new Set([id]));
  const dy = support - bottom;
  if (Math.abs(dy) < 1e-5) return false;
  object.position.y += dy;
  object.updateMatrixWorld(true);
  return true;
}

export function Gizmo({ id, target, mode, axes, onDragMove, onDrop, onDragCancel, floorSnap }: GizmoProps) {
  const snap = useEditor((s) => s.snap);
  const drag = useRef<{ cancelled: boolean; axis: string | null } | null>(null);
  const dragKey = `gizmo:${id}`;
  const landing = (): boolean => floorSnap === true && mode === 'translate' && editor.get().floorSnap;

  const snapBack = (): void => {
    const entity = docs.store.getState().doc.entities[id];
    if (entity && target.current) applyTransform(target.current, entity.transform);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !drag.current || drag.current.cancelled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      drag.current.cancelled = true;
      dropFrameWork(dragKey);
      docs.transaction.cancel();
      playback.clearUnkeyed(id); // B14: the keyed object goes back to its keys
      onDragCancel?.();
      const entity = docs.store.getState().doc.entities[id];
      if (entity && target.current) applyTransform(target.current, entity.transform);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // Unmounted mid-drag (tool switch, deletion): keep what was done as one step.
      if (drag.current && !drag.current.cancelled) docs.transaction.commit();
      drag.current = null;
      gizmo.hot = false;
      interaction.end('gizmo');
    };
  }, [id, target, onDragCancel, dragKey]);

  return (
    <TransformControls
      object={target as RefObject<Object3D>}
      mode={mode}
      size={0.9}
      showX={axes !== 'y'}
      showY={axes !== 'xz'}
      showZ={axes !== 'y'}
      translationSnap={snap ? SNAP.translate : null}
      rotationSnap={snap ? (SNAP.rotateDeg * Math.PI) / 180 : null}
      scaleSnap={snap ? SNAP.scale : null}
      onChange={(e) => {
        const controls = (e as { target?: ControlsState } | undefined)?.target;
        if (controls) gizmo.hot = controls.axis !== null || controls.dragging;
      }}
      onMouseDown={(e) => {
        drag.current = { cancelled: false, axis: (e as { target?: ControlsState } | undefined)?.target?.axis ?? null };
        gizmo.hot = true;
        docs.transaction.begin(LABELS[mode], `gizmo:${id}`);
      }}
      onObjectChange={() => {
        const object = target.current;
        if (!object || !drag.current) return;
        interaction.begin('gizmo');
        if (drag.current.cancelled) snapBack();
        else {
          if (landing() && !isVerticalDrag(drag.current.axis)) landObject(id, object, false);
          const transform = readTransform(object);
          coalesceFrame(dragKey, () => {
            docs.dispatch(setTransform, { id, transform });
            onDragMove?.();
          });
        }
      }}
      onMouseUp={() => {
        flushFrameWork();
        if (drag.current && !drag.current.cancelled) {
          const object = target.current;
          if (object && landing() && isVerticalDrag(drag.current.axis) && landObject(id, object, true)) {
            docs.dispatch(setTransform, { id, transform: readTransform(object) });
          }
          onDrop?.();
          docs.transaction.commit();
        }
        drag.current = null;
        interaction.end('gizmo');
      }}
    />
  );
}

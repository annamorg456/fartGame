// Pose actions (SPEC §7.4, B9; layers §30, L1): the Pose tab and the viewport point picker. Each is one command;
// slider drags run inside a history transaction (one undo step per drag).
import { setLayerAction, type LayerActionPatch } from '../document/commands/layers.ts';
import { setPose, type PosePatch } from '../document/commands/pose.ts';
import { docs } from '../document/store.ts';
import type { ActionLayer, Id, Vec3 } from '../document/types.ts';
import { create } from 'zustand';

export function setCharacterPose(ids: Id[], pose: PosePatch, label?: string, coalesce?: string): void {
  docs.dispatch(setPose, { ids, pose, label, coalesce });
}

/** L1: add, change or remove (null) a layer action; slider drags coalesce by key. */
export function setCharacterLayer(ids: Id[], layer: ActionLayer, action: LayerActionPatch | null, label?: string, coalesce?: string): void {
  docs.dispatch(setLayerAction, { ids, layer, action, label, coalesce });
}

export function beginPoseDrag(ids: Id[], key: string, label: string): void {
  docs.transaction.begin(label, `pose:${ids.join(',')}:${key}`);
}

export function endPoseDrag(): void {
  if (docs.transaction.active) docs.transaction.commit();
}

/** Look at a picked point (the viewport picker): mode and point in one undo step. */
export function setLookAtPoint(ids: Id[], point: Vec3): void {
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  setCharacterPose(ids, { lookAt: { mode: 'point', point: [round(point[0]), round(point[1]), round(point[2])] } }, 'Look at point');
}

/** Editor preference (not saved in the project): new characters start their clip at a random offset. */
export const usePosePrefs = create<{ randomOffset: boolean }>()(() => ({ randomOffset: true }));

/** Start offset for a new character: random in 0–4 s when the preference is on (idles never sync), else 0. */
export function newCharacterOffset(): number {
  return usePosePrefs.getState().randomOffset ? Math.round(Math.random() * 4000) / 1000 : 0;
}

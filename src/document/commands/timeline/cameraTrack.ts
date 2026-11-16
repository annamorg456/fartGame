// Camera track commands (SPEC §26.1, C3): "Cut here", move a border, change a block (camera, transition, length) and
// remove a block. The track stays contiguous over the duration (`normalizeTrack`); each edit is one undo step (a border
// drag is a transaction in the panel).
import type { CameraCut } from '../../../animation/timeline/model.ts';
import { cutHere, moveBorder, normalizeTrack, removeBlock, TRANSITION_DEFAULTS } from '../../../cameras/cuts.ts';
import type { Command } from '../../store.ts';
import type { Id } from '../../types.ts';
import { plain } from './keys.ts';

export const cutCameraHere: Command<{ t: number; cameraId: Id; ids: Id[]; fallback: Id | null }> = {
  type: 'timeline/cut-here',
  label: () => 'Cut here',
  apply: (doc, { t, cameraId, ids, fallback }) => {
    if (doc.entities[cameraId]?.kind !== 'camera') return;
    const pool = [...ids];
    let n = 0;
    const newId = (): Id => pool.shift() ?? `${ids[0] ?? 'cut'}-${++n}`;
    const tl = doc.timeline;
    tl.cameraTrack = cutHere(plain(tl.cameraTrack) as CameraCut[], t, cameraId, tl.duration, newId,
      fallback && doc.entities[fallback]?.kind === 'camera' ? fallback : null);
  },
};

export const moveCameraCut: Command<{ index: number; t: number; coalesce?: string }> = {
  type: 'timeline/move-cut',
  label: () => 'Move cut',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { index, t }) => {
    const tl = doc.timeline;
    tl.cameraTrack = moveBorder(plain(tl.cameraTrack) as CameraCut[], index, t, tl.duration);
  },
};

export type CameraCutPatch = Partial<Pick<CameraCut, 'cameraId' | 'transitionIn' | 'transitionDuration'>>;

export const updateCameraCut: Command<{ id: Id; patch: CameraCutPatch; coalesce?: string }> = {
  type: 'timeline/update-cut',
  label: ({ patch }) => (patch.cameraId ? 'Change shot camera' : 'Change transition'),
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, patch }) => {
    const tl = doc.timeline;
    const track = plain(tl.cameraTrack) as CameraCut[];
    const cut = track.find((c) => c.id === id);
    if (!cut) return;
    if (patch.cameraId && doc.entities[patch.cameraId]?.kind === 'camera') cut.cameraId = patch.cameraId;
    if (patch.transitionIn && patch.transitionIn !== cut.transitionIn) {
      cut.transitionIn = patch.transitionIn;
      cut.transitionDuration = TRANSITION_DEFAULTS[patch.transitionIn];
    }
    if (patch.transitionDuration !== undefined && Number.isFinite(patch.transitionDuration)) cut.transitionDuration = patch.transitionDuration;
    tl.cameraTrack = normalizeTrack(track, tl.duration);
  },
};

export const removeCameraCut: Command<{ id: Id }> = {
  type: 'timeline/remove-cut',
  label: () => 'Remove shot',
  apply: (doc, { id }) => {
    const tl = doc.timeline;
    tl.cameraTrack = removeBlock(plain(tl.cameraTrack) as CameraCut[], id, tl.duration);
  },
};

export const clearCameraTrack: Command<Record<string, never>> = {
  type: 'timeline/clear-cuts',
  label: () => 'Clear camera track',
  apply: (doc) => {
    doc.timeline.cameraTrack = [];
  },
};

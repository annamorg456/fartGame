// Time remap commands (SPEC §26.2, C3): add a slow-mo range or a freeze frame, change one, remove one, and the
// "pitch follows slow-mo" switch. Ranges are scene seconds, cleaned with `sanitizeRemap` (no overlapping slow-mos,
// speeds 0.25–0.75, holds 0.1–10 s). One undo step each (field drags coalesce).
import type { TimeRemapRange } from '../../../animation/timeline/model.ts';
import { sanitizeRemap } from '../../../cameras/timeRemap.ts';
import type { Command } from '../../store.ts';
import type { Id } from '../../types.ts';
import { plain } from './keys.ts';

export const addRemapRange: Command<{ range: TimeRemapRange }> = {
  type: 'timeline/add-remap',
  label: ({ range }) => (range.type === 'slowmo' ? 'Add slow-mo' : 'Add freeze frame'),
  apply: (doc, { range }) => {
    const tl = doc.timeline;
    if (tl.timeRemap.some((r) => r.id === range.id)) return;
    tl.timeRemap = sanitizeRemap([...(plain(tl.timeRemap) as TimeRemapRange[]), plain(range)], tl.duration);
  },
};

export type RemapPatch = Partial<{ start: number; end: number; speed: number; at: number; hold: number; crashZoom: boolean }>;

export const updateRemapRange: Command<{ id: Id; patch: RemapPatch; coalesce?: string }> = {
  type: 'timeline/update-remap',
  label: () => 'Change time remap',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, patch }) => {
    const tl = doc.timeline;
    const list = plain(tl.timeRemap) as TimeRemapRange[];
    const i = list.findIndex((r) => r.id === id);
    const cur = list[i];
    if (!cur) return;
    const num = (v: number | undefined, fallback: number): number => (v !== undefined && Number.isFinite(v) ? v : fallback);
    list[i] = cur.type === 'slowmo'
      ? { ...cur, start: num(patch.start, cur.start), end: num(patch.end, cur.end), speed: num(patch.speed, cur.speed) }
      : { ...cur, at: num(patch.at, cur.at), hold: num(patch.hold, cur.hold),
        ...(patch.crashZoom !== undefined ? { crashZoom: patch.crashZoom } : {}) };
    tl.timeRemap = sanitizeRemap(list, tl.duration);
  },
};

export const removeRemapRanges: Command<{ ids: Id[] }> = {
  type: 'timeline/remove-remap',
  label: ({ ids }) => (ids.length > 1 ? 'Remove time remaps' : 'Remove time remap'),
  apply: (doc, { ids }) => {
    doc.timeline.timeRemap = doc.timeline.timeRemap.filter((r) => !ids.includes(r.id));
  },
};

export const setPitchFollowsSlowmo: Command<{ on: boolean }> = {
  type: 'timeline/remap-pitch',
  label: () => 'Toggle pitch follows slow-mo',
  apply: (doc, { on }) => {
    if (on) delete doc.timeline.pitchFollowsSlowmo;
    else doc.timeline.pitchFollowsSlowmo = false;
  },
};

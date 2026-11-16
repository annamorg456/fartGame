// "Grab blanket" keys and the burrito wrap (SPEC §44.2, BLQ2): step keys on a character's `character.blanket.l / r /
// wrap` params at a time. The first key after none also keys "off" at 0, so the grab only starts where it is keyed.
// One undo step each.
import { snapToFrame } from '../../animation/timeline/model.ts';
import { GRAB_PARAM_IDS } from '../../blanket/grabWindows.ts';
import type { Command } from '../store.ts';
import type { Id } from '../types.ts';
import { pruneTracks, tracksOf, upsertKey } from './timeline/keys.ts';

export type GrabKey = keyof typeof GRAB_PARAM_IDS;

export const keyBlanketGrab: Command<{ id: Id; key: GrabKey; t: number; on: boolean }> = {
  type: 'character/blanket-grab',
  label: ({ key, on }) => (key === 'wrap' ? (on ? 'Wrap in the blanket' : 'Unwrap from the blanket') : on ? 'Grab the blanket' : 'Let go of the blanket'),
  apply: (doc, { id, key, t, on }) => {
    const e = doc.entities[id];
    if (e?.kind !== 'character' || !Number.isFinite(t)) return;
    e.blanketGrab ??= { l: 0, r: 0, wrap: 0 };
    const tracks = tracksOf(doc, id);
    tracks.params ??= {};
    const list = (tracks.params[GRAB_PARAM_IDS[key]] ??= []);
    const at = snapToFrame(Math.min(Math.max(0, t), doc.timeline.duration), doc.timeline.fps);
    if (at > 0 && !list.some((k) => k.t < at)) upsertKey(list, 0, 0, doc.timeline.fps, 'linear');
    upsertKey(list, at, on ? 1 : 0, doc.timeline.fps, 'linear');
    pruneTracks(doc, id);
  },
};

/** Removes every grab key and the wrap of a character (and the field). */
export const clearBlanketGrab: Command<{ id: Id }> = {
  type: 'character/blanket-grab-clear',
  label: () => 'Clear blanket grabs',
  apply: (doc, { id }) => {
    const e = doc.entities[id];
    if (e?.kind !== 'character') return;
    delete e.blanketGrab;
    const params = doc.timeline.tracks[id]?.params;
    if (params) for (const pid of Object.values(GRAB_PARAM_IDS)) delete params[pid];
    pruneTracks(doc, id);
  },
};

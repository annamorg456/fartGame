// Grab windows of the bed actions and blanket clips (SPEC §44.2, BLQ2), and the grab weights of a character at a time.
// Windows are clip seconds per hand, read off the authored key poses (asset-pipeline/config/poses/bed, under_covers):
// get in lifts the side with the right hand and pulls the blanket up with both; get out and jump out throw it off;
// pull over the head, peek and the yank move it with both hands.
// Right-side bed actions are the left ones mirrored (hands swap); cover clips play the same on both sides. Custom
// animation keys "Grab blanket" per hand and the burrito wrap on the character (`CharacterEntity.blanketGrab`, step
// params `character.blanket.l / r / wrap`). Pure.
import type { Keyframe } from '../animation/timeline/model.ts';
import type { CharacterEntity, Id, SceneDoc } from '../document/types.ts';
import { actionTime, bedActionOfClip, blockEnd } from './bedActions.ts';
import { type GrabWindow, handGrab, mirrorWindows, steppedGrab } from './cloth/grab.ts';

const both = (from: number, to: number): GrabWindow[] => [{ hand: 'l', from, to }, { hand: 'r', from, to }];

/** Left-side bed actions by action id without the side (`get_in_back`, …). */
const BED_WINDOWS: Readonly<Record<string, readonly GrabWindow[]>> = {
  // The right hand takes the hem at 0.7 s and lifts the side until the turn (1.55 s); both hands pull it up at the end.
  get_in_back: [{ hand: 'r', from: 0.62, to: 1.5 }, ...both(5.05, 5.95)],
  get_in_side: [{ hand: 'r', from: 0.62, to: 1.5 }, ...both(5.5, 6.3)],
  // Both hands throw the cover back as the legs swing out.
  get_out: both(0.38, 1.05),
  // A startled fling.
  jump_out: both(0.1, 0.55),
};

/** Cover clips by library id without the `clip.` prefix. */
const COVER_WINDOWS: Readonly<Record<string, readonly GrabWindow[]>> = {
  // Pull it over the head, lower it to the eyes to peek, let it down.
  cov_hide_peek: [...both(0.3, 1.25), ...both(2.5, 3.2), ...both(4.1, 4.95)],
  // Grab and yank it off (released mid-throw so it flies).
  cov_yank: both(1.75, 2.45),
  // Bolt upright, throwing it forward.
  cov_pair_bolt_a: both(0.15, 0.5),
  cov_pair_bolt_b: both(0.15, 0.5),
  // BLQ3 (§44.3): no windows on toss and turn, roll over or the foot-end gag: a grabbing hand pinned a fistful of the
  // duvet and dragged the whole of it after the hand (three in a bed: the sleeper at the edge was bare within a second;
  // the gag pulled it off both sleepers); body friction drags it enough.
};

/** The grab windows of a clip (empty when it has none). */
export function clipGrabWindows(clipId: string): readonly GrabWindow[] {
  const action = bedActionOfClip(clipId);
  if (action) {
    const key = action.kind === 'get_in' ? `get_in_${action.ending ?? 'back'}` : action.kind;
    const windows = BED_WINDOWS[key] ?? [];
    return action.side === 'r' ? mirrorWindows(windows) : windows;
  }
  return COVER_WINDOWS[clipId.replace(/^clip\./, '')] ?? [];
}

/** Ids of the step params of the "Grab blanket" keys and the burrito wrap. */
export const GRAB_PARAM_IDS = { l: 'character.blanket.l', r: 'character.blanket.r', wrap: 'character.blanket.wrap' } as const;

export interface GrabWeights {
  l: number;
  r: number;
  wrap: number;
}

export const NO_GRAB: GrabWeights = { l: 0, r: 0, wrap: 0 };

/** True when the character has keyed grabs or a wrap (or the field at all). */
export const hasGrabKeys = (c: CharacterEntity): boolean => c.blanketGrab !== undefined;

function keyed(keys: readonly Keyframe<number>[] | undefined, base: number, t: number): number {
  return steppedGrab(keys ?? [], base, t);
}

/**
 * Grab weights (0–1) of a character's hands and wrap at scene time t for a blanket: the grab windows of its base-layer
 * blocks playing at t (blocks linked to another blanket do not count) and its own keys.
 */
export function grabWeightsAt(doc: Pick<SceneDoc, 'entities' | 'timeline'>, characterId: Id, blanketId: Id, t: number): GrabWeights {
  const entity = doc.entities[characterId];
  if (entity?.kind !== 'character') return NO_GRAB;
  const tracks = doc.timeline.tracks[characterId];
  let l = 0;
  let r = 0;
  for (const block of tracks?.layers?.base ?? []) {
    if (t < block.start || t >= blockEnd(block)) continue;
    if (block.linked?.blanketId && block.linked.blanketId !== blanketId) continue;
    const windows = clipGrabWindows(block.clipId);
    if (windows.length === 0) continue;
    let local = actionTime(block, t);
    if (block.loop) {
      const len = windows.reduce((m, w) => Math.max(m, w.to), 0);
      if (len > 0 && local > len) continue;
    }
    local = Math.max(0, local);
    l = Math.max(l, handGrab(windows, 'l', local));
    r = Math.max(r, handGrab(windows, 'r', local));
  }
  const own = entity.blanketGrab;
  let wrap = 0;
  if (own) {
    const params = tracks?.params;
    l = Math.max(l, keyed(params?.[GRAB_PARAM_IDS.l], own.l, t));
    r = Math.max(r, keyed(params?.[GRAB_PARAM_IDS.r], own.r, t));
    wrap = keyed(params?.[GRAB_PARAM_IDS.wrap], own.wrap, t);
  }
  return { l, r, wrap };
}

// Bed actions (SPEC §28.4, BL2): get into bed (left or right side, ending on the back or the side), get out, jump out.
// Each is one Base-layer clip block linked to the bed's blanket (`ClipBlock.linked.blanketId`). The block is the whole
// action: while it plays, the character stands on the bed's get-in anchor of its side (the clips are authored in that
// frame, so moving the bed moves the action) and the action's blanket tracks drive the blanket; its start and end are
// step events for the attachment and the blanket (bedOverlay.ts), so moving the block moves all of it. Pure data.
import type { ClipBlock, Easing } from '../animation/timeline/model.ts';

type Id = string;

export type BedSide = 'l' | 'r';
/** BL3: 'cover' = an under-the-covers clip with blanket tracks (coverClips.ts); it never moves the character. */
export type BedActionKind = 'get_in' | 'get_out' | 'jump_out' | 'cover';
export type BedEnding = 'back' | 'side';

/** A blanket track value: a number, or the blanket's value when the action starts. */
export type BedTrackValue = number | 'start';

export interface BedKey {
  /** Seconds into the action (clip time). */
  t: number;
  value: BedTrackValue;
  easing?: Easing;
}

/** Body adaptation window (clip seconds): ramps 0 → 1 over [a, b], holds to c, ramps back to 0 at d. */
export type Window = readonly [number, number, number, number];

export interface BedAction {
  id: string;
  kind: BedActionKind;
  side: BedSide;
  ending: BedEnding | null;
  label: string;
  clipId: string;
  /** The bed anchor the character stands on (anchor id = type in the bed's anchor list). */
  anchor: 'get_in_l' | 'get_in_r';
  /** Clip length (seconds). */
  duration: number;
  /** Side lift of the action's side and the cover, relative to the action start (§28.4 `blanketTracks`). */
  blanketTracks: { sideLift: readonly BedKey[]; cover: readonly BedKey[] };
  /** What the character keeps after the action: its Pose-tab clip and the placement yaw on the anchor. */
  after: { clipId: string; yaw: number };
  /** Body adaptation (bedAdapt.ts): feet planted on the floor, pelvis on the mattress, head on the pillow. */
  adapt: { feet: Window; pelvis: Window; pillow: Window };
}

const getIn = (side: BedSide, ending: BedEnding): BedAction => {
  const end = ending === 'back' ? 6.5 : 6.8;
  const pullFrom = ending === 'back' ? 5.15 : 5.6;
  const pullTo = ending === 'back' ? 5.85 : 6.2;
  return {
    id: `get_in_${side}_${ending}`, kind: 'get_in', side, ending,
    label: `Get into bed (${side === 'l' ? 'left' : 'right'}, on ${ending})`,
    clipId: `clip.bed_get_in_${side}_${ending}`, anchor: side === 'l' ? 'get_in_l' : 'get_in_r', duration: end,
    blanketTracks: {
      // The arm lifts the side (0.7 → 1.3 s) and lowers it once the legs are in.
      sideLift: [{ t: 0, value: 'start' }, { t: 0.7, value: 'start' }, { t: 1.3, value: 1 }, { t: 3.75, value: 1 }, { t: 4.6, value: 0 }],
      // Turned back with the same gesture, pulled up from 0.3 to 0.9 with the hands.
      cover: [{ t: 0, value: 'start' }, { t: 0.7, value: 'start' }, { t: 1.3, value: 0.3 }, { t: pullFrom, value: 0.3 }, { t: pullTo, value: 0.9 }],
    },
    after: { clipId: `clip.bed_lie_${side}_${ending}`, yaw: 0 },
    adapt: { feet: [-1, 0, 3.15, 3.5], pelvis: [2.4, 2.8, end + 1, end + 2], pillow: [3.9, 4.4, end + 1, end + 2] },
  };
};

const getOut = (side: BedSide): BedAction => ({
  id: `get_out_${side}`, kind: 'get_out', side, ending: null,
  label: `Get out of bed (${side === 'l' ? 'left' : 'right'})`,
  clipId: `clip.bed_get_out_${side}`, anchor: side === 'l' ? 'get_in_l' : 'get_in_r', duration: 4.2,
  blanketTracks: {
    sideLift: [{ t: 0, value: 'start' }, { t: 0.5, value: 'start' }, { t: 1.2, value: 0.7 }, { t: 2.0, value: 0.7 }, { t: 2.6, value: 0 }],
    cover: [{ t: 0, value: 'start' }, { t: 0.45, value: 'start' }, { t: 0.95, value: 0.3 }],
  },
  after: { clipId: 'clip.stand_neutral', yaw: 180 },
  adapt: { feet: [1.9, 2.2, 6, 7], pelvis: [-2, -1, 2.6, 3.0], pillow: [-2, -1, 0.9, 1.4] },
});

const jumpOut = (side: BedSide): BedAction => ({
  id: `jump_out_${side}`, kind: 'jump_out', side, ending: null,
  label: `Jump out of bed (${side === 'l' ? 'left' : 'right'})`,
  clipId: `clip.bed_jump_out_${side}`, anchor: side === 'l' ? 'get_in_l' : 'get_in_r', duration: 2.0,
  blanketTracks: {
    sideLift: [{ t: 0, value: 'start' }, { t: 0.2, value: 'start' }, { t: 0.5, value: 1, easing: 'easeOut' }, { t: 1.2, value: 0.35 }, { t: 1.8, value: 0 }],
    cover: [{ t: 0, value: 'start' }, { t: 0.15, value: 'start' }, { t: 0.55, value: 0, easing: 'easeOut' }],
  },
  after: { clipId: 'clip.stand_neutral', yaw: 180 },
  adapt: { feet: [0.95, 1.05, 6, 7], pelvis: [-2, -1, 0.2, 0.4], pillow: [-2, -1, 0.1, 0.3] },
});

export const BED_ACTIONS: readonly BedAction[] = (['l', 'r'] as const).flatMap((side) => [
  getIn(side, 'back'), getIn(side, 'side'), getOut(side), jumpOut(side),
]);

const BY_ID = new Map(BED_ACTIONS.map((a) => [a.id, a]));
const BY_CLIP = new Map(BED_ACTIONS.map((a) => [a.clipId, a]));

export const bedAction = (id: string): BedAction | undefined => BY_ID.get(id);
export const bedActionOfClip = (clipId: string): BedAction | undefined => BY_CLIP.get(clipId);

/** The action of a kind for a side (get-in also needs the ending). */
export function findBedAction(kind: BedActionKind, side: BedSide, ending: BedEnding = 'back'): BedAction {
  const id = kind === 'get_in' ? `get_in_${side}_${ending}` : `${kind}_${side}`;
  return BY_ID.get(id)!;
}

/** True for clips that only make sense as bed actions (their lying loops are ordinary pose clips). */
export const isBedActionClip = (clipId: string): boolean => BY_CLIP.has(clipId);

/** Clip time of a block at scene time t. */
export const actionTime = (block: Pick<ClipBlock, 'start' | 'speed' | 'offset'>, t: number): number =>
  (t - block.start) * block.speed + block.offset;

export const blockEnd = (block: Pick<ClipBlock, 'start' | 'length'>): number => block.start + block.length;

/** Blend-in of a bed action block (from whatever pose came before); the Pose-tab clip switches after it. */
export const BED_BLEND_IN = 0.3;
const CLIP_SWITCH = BED_BLEND_IN + 0.1;

/** Scene time at which the overlay switches the Pose-tab clip to the action's after-clip (hidden under the block). */
export const clipSwitchTime = (block: Pick<ClipBlock, 'start' | 'length'>): number =>
  block.start + Math.min(CLIP_SWITCH, block.length);

/** A new linked block for an action at `start` (full length, normal speed, no blend out: the after-clip matches). */
export function bedActionBlock(action: BedAction, blanketId: Id, start: number, id: Id): ClipBlock {
  return {
    id, clipId: action.clipId, start, length: action.duration, speed: 1, offset: 0, weight: 1,
    blendIn: BED_BLEND_IN, blendOut: 0, loop: false, linked: { blanketId },
  };
}

/** Trapezoid weight of an adaptation window at clip time t. */
export function windowWeight(w: Window, t: number): number {
  const [a, b, c, d] = w;
  if (t <= a || t >= d) return 0;
  if (t < b) return smooth((t - a) / Math.max(1e-6, b - a));
  if (t <= c) return 1;
  return smooth((d - t) / Math.max(1e-6, d - c));
}

const smooth = (u: number): number => u * u * (3 - 2 * u);

/** The side of the bed nearest to a point in bed space (+X = the lying person's left). */
export const nearestSide = (bedLocalX: number): BedSide => (bedLocalX >= 0 ? 'l' : 'r');

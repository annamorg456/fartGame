// Marker-based contact solver (SPEC §8.3, B10): after the pose and body are applied, measure the deformed body markers
// (seat, back, feet) and slide the character so it rests on the anchor instead of floating or sinking:
//   - sit / sit_edge: the lowest `seat` marker sits at surfaceHeight − sink; with a backrest, the body slides along the
//     anchor's forward axis until the first part to touch the backrest plane does: the rearmost `back` marker above
//     the seat or the rearmost `seat` marker (the buttocks, when the clip leans forward). The slide never puts the
//     knees behind the seat's front edge: on a seat deeper than the thighs the character sits forward with a gap
//     behind (the Fit layer leans the torso back into it, §43.1), instead of pushing its shins through the cushion.
//   - lie_back: the lowest seat/back marker sits at surfaceHeight − sink (follow-up #44: the heels no longer lift the
//     body); with a backrest (the head boxes, follow-up #41) the body slides along so the neck is on that plane, the
//     head beyond it, whatever the body's length. On a tilted anchor (a bed's lie_left / lie_right raise the head end)
//     the lowest point is found with the raised end lifted by the tilt: a body whose upper back was lowest untilted (the
//     male lying clips) rested by it, and the tilt then lifted its trunk out of the mattress's sink.
//   - lie_front / lie_side (follow-up #44): the lowest point of the trunk sits at surfaceHeight − sink (the seat and
//     back markers face up or sideways there, and a limb does not decide the contact).
//   - crouch / kneel (follow-up #44): the lowest point of the body (the soles; the knee on the ground) sits on the
//     surface; soles do not sink like the glutes, a kneel presses in by the sink.
//   - lean: the rearmost `back` marker touches the wall plane; the lowest foot marker goes to the floor.
//   - stand_facing: the lowest foot marker goes to the floor.
// The rest heights are seatPoints.ts restingLow(), the same rule as the seat points of auto frames.
// The result is a translation in attach-frame space ([left, up, forward]) applied before the Placement offset, so the
// user's offset stays relative to the solved contact. Pure: the inputs are measured by the runtime (measure.ts).
import type { AttachmentPose } from './attachment/model.ts';
import { lowestOf, restingLow, type SeatInputs } from './attachment/seatPoints.ts';
import type { AnchorType } from './anchors.ts';

type Vec3 = [number, number, number];

/** How far the seat sinks into the cushion so it looks seated, not floating (SPEC §8.3). */
export const SINK = 0.01;
/** The back slide never moves more than this (a pose without a reclined back must not fly off the seat). */
export const MAX_BACK_SLIDE = 0.25;
/** Vertical corrections are clamped to this (a broken measurement must not throw the character across the room). */
export const MAX_LIFT = 3;
/** The knee joints stay at least this far in front of the seat's front edge (the calf behind the joint clears it). */
export const KNEE_CLEAR = 0.04;
/** The front-edge limit never moves a character forward of the anchor by more than this. */
export const MAX_FRONT_PUSH = 0.12;

export interface ContactInput {
  type: AnchorType;
  family: AttachmentPose;
  /** Surface height relative to the frame origin (anchors.ts surfaceInFrame). */
  surface: number;
  /** Distance from the frame origin back to the backrest / wall plane, when there is one. */
  backrest?: number | undefined;
  /** Distance from the frame origin forward to the seat's front edge, when measured (sit families). */
  front?: number | undefined;
  /** The feet go to the floor. */
  floor?: boolean | undefined;
  /** The floor height in frame space (−frame world height for an upright frame); used when `floor` is set. */
  floorInFrame: number;
  /** The seat point (root space) the resolution puts on the frame origin. */
  seat: Vec3;
  /** Measured markers, lowest points, knee and neck joints in root space (the runtime caches them per clip, body, outfit). */
  inputs: Pick<SeatInputs, 'markers' | 'knees' | 'lowest' | 'trunkLowest' | 'neck'>;
  sink?: number;
  /** The anchor's tilt for the family (degrees about the frame's left axis, anchors.ts anchorPlacement; 0: none). */
  tiltDeg?: number | undefined;
}

/**
 * The resting inputs as a tilted anchor holds them: a point toward the raised end (behind the seat point, which sits on
 * the frame origin, along −Z where lying clips have the head) rises by its distance × sin(tilt); the rest keeps its
 * height (the lying Fit levels the legs against the tilt, fitLying.ts levelLegs, and the glutes by the seat point stay
 * where they rest: measured on the beds, the untilted rule already sank the glute-resting bodies by the soft sink).
 * Unchanged without a tilt.
 */
export function tiltedRest(inputs: ContactInput['inputs'], seat: Vec3, tiltDeg: number | undefined): Pick<SeatInputs, 'markers' | 'lowest' | 'trunkLowest'> {
  if (!tiltDeg) return inputs;
  const s = Math.sin((tiltDeg * Math.PI) / 180);
  const turn = (p: Vec3): Vec3 => [p[0], p[1] + Math.max(0, seat[2] - p[2]) * s, p[2]];
  const markers = Object.fromEntries(Object.entries(inputs.markers).map(([k, v]) => [k, v.map(turn)]));
  return { markers, lowest: inputs.lowest ? turn(inputs.lowest) : inputs.lowest, trunkLowest: inputs.trunkLowest ? turn(inputs.trunkLowest) : inputs.trunkLowest };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round = (v: number): number => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
};

function rearmost(set: ReadonlyArray<Vec3> | undefined, minY: number | null): number | null {
  let z: number | null = null;
  for (const p of set ?? []) {
    if (minY !== null && p[1] < minY) continue;
    if (z === null || p[2] < z) z = p[2];
  }
  return z;
}

function foremost(set: ReadonlyArray<Vec3> | undefined): number | null {
  let z: number | null = null;
  for (const p of set ?? []) if (z === null || p[2] > z) z = p[2];
  return z;
}

const minOf = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b));

const SIT_FAMILIES: ReadonlySet<AttachmentPose> = new Set(['sit', 'sit-cross-legged', 'sit-legs-dangling']);

/** The contact correction in attach-frame space ([left, up, forward]). Zero where nothing applies. */
export function solveContact(input: ContactInput): Vec3 {
  const { markers } = input.inputs;
  const seat = input.seat;
  // Soles do not sink like the glutes (a squat on its feet).
  const sink = input.family === 'crouch-inside' ? 0 : input.sink ?? SINK;
  let dy = 0;
  let dz = 0;

  if (input.floor) {
    // Feet on the floor: the lowest sole goes to the floor plane.
    const footY = lowestOf([markers.foot_l, markers.foot_r]) ?? 0;
    dy = input.floorInFrame - (footY - seat[1]);
  } else {
    const low = restingLow(input.family, tiltedRest(input.inputs, seat, input.tiltDeg));
    if (low !== null) dy = input.surface - sink - (low - seat[1]);
  }

  const sitting = SIT_FAMILIES.has(input.family);
  const hasBack = input.backrest !== undefined && (input.type === 'sit' || input.type === 'sit_edge' || input.type === 'lean');
  // A squat in a sit spot (the bathtub) also backs up to the backrest, rump first.
  if (hasBack && (sitting || input.family === 'crouch-inside' || input.type === 'lean')) {
    // Leaning: the back. Sitting: the back above the seat or the buttocks, whichever is further back touches first
    // (a clip leaning forward keeps its back off the backrest; sliding until the back touched pushed the hips and the
    // knees 15 cm too far back on a couch).
    const back = input.type === 'lean' ? rearmost(markers.back, null) : minOf(rearmost(markers.back, seat[1] + 0.12), rearmost(markers.seat, null));
    if (back !== null) dz = clamp(-(input.backrest ?? 0) - (back - seat[2]), -MAX_BACK_SLIDE, MAX_BACK_SLIDE);
  }
  // Lying on the back with a wall at the head end (the head boxes): the neck goes onto the wall plane (lay-back clips
  // lie head first along −Z, the frame's back), so a short body does not push its skull through the wall.
  const neck = input.inputs.neck;
  if (input.family === 'lay-back' && input.type === 'lie_back' && input.backrest !== undefined && neck) {
    dz = clamp(-input.backrest - (neck[2] - seat[2]), -MAX_BACK_SLIDE, MAX_BACK_SLIDE);
  }
  // Seat deeper than the thighs: the knees stay in front of the front edge, so the shins hang in front of the seat.
  const knee = sitting && input.front !== undefined ? foremost(input.inputs.knees) : null;
  if (knee !== null) {
    const least = Math.min(MAX_FRONT_PUSH, (input.front ?? 0) + KNEE_CLEAR - (knee - seat[2]));
    if (dz < least) dz = least;
  }
  return [0, round(clamp(dy, -MAX_LIFT, MAX_LIFT)), round(dz)];
}

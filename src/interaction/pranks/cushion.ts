// Whoopee cushion (SPEC §23.2, P4): where it sits in a sit anchor's under slot, and its squash/deflate morph weights
// at scene time t. The weights are a pure function of the trigger times and the "pressed" intervals (someone sitting on
// it) from derivedEvents.ts, so scrubbing over a trigger repeats it identically. No React.
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { AnchorDef } from '../anchors.ts';

type Vec3 = [number, number, number];

/** "Hide under cushion": 4 cm down into the seat plus a slight squash, so only a bump shows. */
export const HIDE_DEPTH = 0.04;
export const HIDE_SQUASH = 0.3;
/** Squash curve (§23.2): 0.08 s squash, then a 0.6 s partial re-inflate. */
export const SQUASH_IN = 0.08;
export const REINFLATE = 0.6;
/** Squash held while someone keeps sitting on it, and the deflate amount after it fired. */
export const SEATED_SQUASH = 0.6;
export const FIRED_DEFLATE = 0.85;
/** Seconds the cushion takes to puff back up once it is free again. */
export const RECOVER = 1.5;
/** A cushion within this horizontal distance of a free under slot snaps onto it (same radius as characters, §8.2). */
export const CUSHION_SNAP_RADIUS = 0.6;

const DEG = Math.PI / 180;

/** True for anchors with an under slot (sit anchors unless `under: false`, §8.1). */
export function hasUnderSlot(anchor: Pick<AnchorDef, 'type' | 'under'>): boolean {
  return (anchor.type === 'sit' || anchor.type === 'sit_edge') && anchor.under !== false;
}

/** The cushion's place on an anchor, local to the furniture: on the seat surface (or 4 cm into it when hidden). */
export function cushionOnAnchor(anchor: AnchorDef, hidden: boolean): { position: Vec3; rotationYDeg: number } {
  const y = anchor.surfaceHeight - (hidden ? HIDE_DEPTH : 0);
  return { position: [anchor.position[0], y, anchor.position[2]], rotationYDeg: anchor.rotationYDeg };
}

const tmpP = new Vector3();
const tmpQ = new Quaternion();
const tmpS = new Vector3();
const yaw = new Quaternion();
const up = new Vector3(0, 1, 0);

/**
 * The cushion's world placement on an anchor of a furniture piece whose world matrix is `target`: the anchor point is
 * scaled with the furniture, the cushion itself is not (its own `scale` is kept). Returns position and quaternion.
 */
export function cushionWorld(target: Matrix4, anchor: AnchorDef, hidden: boolean): { position: Vector3; quaternion: Quaternion } {
  const local = cushionOnAnchor(anchor, hidden);
  const position = new Vector3(...local.position).applyMatrix4(target);
  target.decompose(tmpP, tmpQ, tmpS);
  const quaternion = tmpQ.clone().multiply(yaw.setFromAxisAngle(up, local.rotationYDeg * DEG));
  return { position, quaternion };
}

/** The same placement as a document transform (position, XYZ Euler degrees), for storing a snapped cushion. */
export function cushionWorldMatrix(target: Matrix4, anchor: AnchorDef, hidden: boolean, scale: Vec3): Matrix4 {
  const { position, quaternion } = cushionWorld(target, anchor, hidden);
  return new Matrix4().compose(position, quaternion, new Vector3(...scale));
}

/** When the cushion fires and when someone presses it (derivedEvents.ts `cushionTimelines`). */
export interface CushionTimeline {
  /** Trigger times (manual and derived), sorted. */
  triggers: number[];
  /** [from, to) intervals during which someone sits on it after it fired (or from t = 0: "simply squashed"). */
  pressed: Array<[number, number]>;
}

export interface CushionMorphs {
  squash: number;
  deflate: number;
}

const ease = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const easeOut = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return 1 - (1 - t) * (1 - t);
};

/** The pressed interval at t, or null. */
function pressedAt(pressed: readonly [number, number][], t: number): [number, number] | null {
  for (const p of pressed) if (t >= p[0] && t < p[1]) return p;
  return null;
}

/** The latest end of a pressed interval at or before t (when the cushion was last let go), or -Infinity. */
function releasedBefore(pressed: readonly [number, number][], t: number): number {
  let best = -Infinity;
  for (const p of pressed) if (p[1] <= t && p[1] > best) best = p[1];
  return best;
}

/**
 * Morph weights at scene time t (§23.2): a trigger squashes it in 0.08 s, then it re-inflates partially over 0.6 s
 * (to the seated squash while someone sits on it, else fully) while the air leaves (`deflate`). A cushion pressed from
 * t = 0 is simply squashed. Once let go it puffs back up over 1.5 s. Hidden cushions keep a slight squash.
 */
export function cushionMorphs(timeline: CushionTimeline, t: number, hidden: boolean): CushionMorphs {
  const pressed = pressedAt(timeline.pressed, t);
  let last = -Infinity;
  for (const tr of timeline.triggers) if (tr <= t && tr > last) last = tr;
  const rest = pressed ? SEATED_SQUASH : 0;
  let squash = rest;
  let deflate = pressed ? FIRED_DEFLATE : 0;
  const age = t - last;
  if (age >= 0 && age < SQUASH_IN) {
    squash = easeOut(age / SQUASH_IN);
    deflate = FIRED_DEFLATE * ease(age / REINFLATE);
  } else if (age >= SQUASH_IN && age < SQUASH_IN + REINFLATE) {
    squash = 1 + (rest - 1) * ease((age - SQUASH_IN) / REINFLATE);
    deflate = FIRED_DEFLATE * ease(age / REINFLATE);
  } else if (!pressed) {
    // Free again: puff back up from whichever came last (the end of the fart or the moment it was let go).
    const released = releasedBefore(timeline.pressed, t);
    const from = Math.max(released, Number.isFinite(last) ? last + SQUASH_IN + REINFLATE : -Infinity);
    if (Number.isFinite(from)) {
      const k = 1 - ease((t - from) / RECOVER);
      const wasPressed = released >= from - 1e-9;
      squash = (wasPressed ? SEATED_SQUASH : 0) * k;
      deflate = FIRED_DEFLATE * k;
    }
  }
  if (hidden) squash = Math.max(squash, HIDE_SQUASH);
  return { squash: Math.min(1, Math.max(0, squash)), deflate: Math.min(1, Math.max(0, deflate)) };
}

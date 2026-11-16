// The leash's cuffs and ropes as geometry (SPEC §49.4): pure math on world points, so scrubbing and rendering draw the
// same leash. A cuff sits around the wrist a little up the forearm (12 % of the way from the wrist joint to the elbow),
// its D-ring on the side facing the other wrist; the link rope joins the two D-rings and the lead runs from the link's
// middle to the handle's snap. Both ropes are solved by the gas mask hose solver (gasMask/hose.ts: sag, kept length,
// pulled straight past it, resting on bodies, furniture and the floor). Writes into caller-owned arrays where it can.
import type { PushCapsule } from '../../contacts/hairPush.ts';
import { type HoseCurve, hoseCurve, pointAlong } from '../gasMask/hose.ts';
import type { Vec3 } from '../gasMask/model.ts';

/** Where the cuff band's centre sits from the wrist joint toward the elbow (fraction of the forearm). */
export const CUFF_ALONG = 0.12;
/** Inner cuff radius = the body's hand proxy radius × this (a little loose: the round band clears the wrist). */
export const CUFF_FIT = 0.95;
/** Band width along the forearm and thickness (m). */
export const CUFF_WIDTH = 0.035;
export const CUFF_THICK = 0.005;
/** D-ring: ring radius and wire radius (m); the rope ties on at the ring's outer edge. */
export const RING_RADIUS = 0.011;
export const RING_WIRE = 0.0022;
/** Rope radius (m) and polyline points of the link and the lead (few: the ropes are rebuilt every frame). */
export const ROPE_RADIUS = 0.005;
export const LINK_POINTS = 9;
export const LEAD_POINTS = 25;

const DOWN: Vec3 = [0, -1, 0];

/** The cuff's centre and forearm axis (wrist → hand direction) from the hand and lower-arm joints. */
export function cuffCenter(hand: Vec3, lowerarm: Vec3, outCenter: Vec3, outAxis: Vec3): void {
  const dx = hand[0] - lowerarm[0];
  const dy = hand[1] - lowerarm[1];
  const dz = hand[2] - lowerarm[2];
  const l = Math.hypot(dx, dy, dz);
  outCenter[0] = hand[0] - dx * CUFF_ALONG;
  outCenter[1] = hand[1] - dy * CUFF_ALONG;
  outCenter[2] = hand[2] - dz * CUFF_ALONG;
  if (l > 1e-6) {
    outAxis[0] = dx / l; outAxis[1] = dy / l; outAxis[2] = dz / l;
  } else {
    outAxis[0] = 0; outAxis[1] = -1; outAxis[2] = 0;
  }
}

/** Unit direction from the cuff toward `other` across the forearm (the D-ring's side); a fallback when degenerate. */
export function cuffSide(center: Vec3, axis: Vec3, other: Vec3, out: Vec3): void {
  let x = other[0] - center[0];
  let y = other[1] - center[1];
  let z = other[2] - center[2];
  let d = x * axis[0] + y * axis[1] + z * axis[2];
  x -= axis[0] * d; y -= axis[1] * d; z -= axis[2] * d;
  let l = Math.hypot(x, y, z);
  if (l < 1e-5) {
    // The other cuff sits on the axis: the ring goes down (or sideways on a vertical forearm).
    x = 0; y = -1; z = 0;
    if (Math.abs(axis[1]) > 0.9) { x = 1; y = 0; }
    d = x * axis[0] + y * axis[1] + z * axis[2];
    x -= axis[0] * d; y -= axis[1] * d; z -= axis[2] * d;
    l = Math.hypot(x, y, z);
  }
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
}

/** Where the rope ties on to a cuff's D-ring (world): out of the band along `side`. */
export function ringPoint(center: Vec3, side: Vec3, radius: number, out: Vec3): void {
  const r = radius + CUFF_THICK + RING_RADIUS * 1.8;
  out[0] = center[0] + side[0] * r;
  out[1] = center[1] + side[1] * r;
  out[2] = center[2] + side[2] * r;
}

/** The inner cuff radius for a hand proxy radius (m). */
export const cuffRadius = (handProxyRadius: number): number => Math.max(0.018, handProxyRadius * CUFF_FIT);

export interface LeashRopeInput {
  /** The D-ring points of the left and right cuffs and the direction the link leaves each (toward the other). */
  ringL: Vec3;
  dirL: Vec3;
  ringR: Vec3;
  dirR: Vec3;
  /** Where the lead ties on to the handle's snap, and the direction it leaves the snap (into the rope). */
  handle: Vec3;
  handleDir: Vec3;
  length: number;
  linkLength: number;
  obstacles?: readonly PushCapsule[];
  support?: (x: number, z: number, y: number) => number;
  solids?: (p: Vec3, radius: number) => Vec3;
  floorY?: number;
}

export interface LeashRope {
  link: HoseCurve;
  lead: HoseCurve;
}

/** The link between the cuffs and the lead from its middle to the handle. */
export function leashRope(input: LeashRopeInput): LeashRope {
  const shared = {
    radius: ROPE_RADIUS, floorY: input.floorY ?? 0,
    ...(input.obstacles?.length ? { obstacles: input.obstacles } : {}),
    ...(input.support ? { support: input.support } : {}),
    ...(input.solids ? { solids: input.solids } : {}),
  };
  const link = hoseCurve({
    ...shared, start: input.ringL, startDir: input.dirL, end: input.ringR, endDir: input.dirR, length: input.linkLength, points: LINK_POINTS,
  });
  const lead = hoseCurve({
    ...shared, start: pointAlong(link.points, 0.5), startDir: DOWN, end: input.handle, endDir: input.handleDir, length: input.length, points: LEAD_POINTS,
  });
  return { link, lead };
}

/** Nobody wears it: the lead hangs from the handle and lies on the floor (its free end, world). */
export function hangingEnd(handle: Vec3, length: number, floorY = 0): Vec3 {
  return [handle[0] + 0.12, Math.max(floorY + ROPE_RADIUS, handle[1] - length * 0.8), handle[2]];
}

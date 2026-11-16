// The seat's front edge in front of a predefined sit anchor (B10 contact, SPEC §8.3): measured with the Fit layer's
// depth walk (QR1, interaction/fit/support.ts) against the target's meshes, in the anchor's frame (before the contact
// correction), and cached per character until the target, the frame or the height changes. Null when no edge is in
// reach (beds, long benches). The result depends only on the geometry at the frame, so scrubbing and rendering agree.
import type { Matrix4 } from 'three';
import type { Id } from '../../document/types.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { MAX_DEPTH, type SeatSpace, seatDepth, seatSurface, type Vec3 } from '../../interaction/fit/support.ts';
import { ROOM_FLOOR_Y, targetCaster } from '../fit/fitSupport.ts';

const fronts = new Map<Id, { key: string; value: number | null }>();

const k = (v: number): string => (Math.round(v * 1000) / 1000).toFixed(3);

function unit(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** Forward distance from the anchor point to the seat's front edge (m), or null when none was found. */
export function seatFrontOf(id: Id, attachment: Attachment, space: Matrix4, height: number): number | null {
  const e = space.elements;
  const seat: SeatSpace = {
    origin: [e[12]!, e[13]!, e[14]!],
    left: unit(e[0]!, e[1]!, e[2]!),
    up: unit(e[4]!, e[5]!, e[6]!),
    forward: unit(e[8]!, e[9]!, e[10]!),
  };
  const { cast, key: target } = targetCaster(attachment);
  const key = [target, ...seat.origin, ...seat.up, ...seat.forward, height].map((v) => (typeof v === 'number' ? k(v) : v)).join('|');
  const hit = fronts.get(id);
  if (hit && hit.key === key) return hit.value;
  const input = { cast, space: seat, floorWorldY: ROOM_FLOOR_Y, height };
  const depth = seatDepth(input, seatSurface(input));
  const reach = MAX_DEPTH * (height > 0.3 ? height / 1.7 : 1);
  const value = depth >= reach - 1e-6 ? null : depth;
  fronts.set(id, { key, value });
  return value;
}

/** Drops a character's cached front edge (removed characters). */
export function forgetSeatFront(id: Id): void {
  fronts.delete(id);
}

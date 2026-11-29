// The party film's attachments (follow-up #45, SPEC §49.6–§49.7): the ways a body rests on the floor, on the bed or on
// another body in "Game night", as plain document values (createAttachment with an auto frame or a stack anchor), so
// the acts only say where and how. Positions are house coordinates; `forward` is where the body faces (lying: where
// the feet point; on all fours: where the head is). Measured values come from the w5 owners' runtime probes (the
// template guide, section 8) and are quoted where they are used.
import type { Attachment } from '../../src/interaction/attachment/model.ts';
import { createAttachment } from '../../src/interaction/attachment/model.ts';
import type { PropEntity, Vec3 } from '../../src/document/types.ts';
import { round } from '../templateBuilder.ts';

type Placed = Attachment & { clipId: string };

const DEG = Math.PI / 180;
const UP: Vec3 = [0, 1, 0];
const flat = (v: Vec3): Vec3 => {
  const n = Math.hypot(v[0], v[2]) || 1;
  return [round(v[0] / n, 4), 0, round(v[2] / n, 4)];
};

/** Yaw (degrees, 0 = +Z) of a floor direction, and back. */
export const yawOf = (forward: Vec3): number => round(Math.atan2(forward[0], forward[2]) / DEG, 1);
export const forwardOf = (yawDeg: number): Vec3 => [round(Math.sin(yawDeg * DEG), 4), 0, round(Math.cos(yawDeg * DEG), 4)];

/**
 * On all fours on the floor (§49.6 `clip.all_fours`, pose 'kneel'): the frame point is between his knees, his hands
 * about 0.6 m and his head about 0.68 m toward `forward`. A kneel clip on an unattached body sinks 0.3–0.5 m, so he is
 * always attached to the floor while kneeling.
 */
export function floorKneel(position: Vec3, forward: Vec3, clipId = 'clip.all_fours'): Placed {
  return { ...createAttachment({ type: 'floor' }, 'kneel', { position: [position[0], 0, position[2]], normal: UP, forward: flat(forward) }), clipId };
}

/**
 * Sitting cross-legged on the floor (`clip.sit_cross_legged`, the floor's 'sit-cross-legged' frame), facing `forward`:
 * the game's Sniff (src/game/scene/sniffStanding.ts), his eyes about 0.8 m up, at a bent-over girl's hips.
 */
export function floorSit(position: Vec3, forward: Vec3, clipId = 'clip.sit_cross_legged'): Placed {
  return { ...createAttachment({ type: 'floor' }, 'sit-cross-legged', { position: [position[0], 0, position[2]], normal: UP, forward: flat(forward) }), clipId };
}

/** Lying on the back on the floor (§49.6 `clip.lie_back`): the frame point is his pelvis, his feet toward `forward`. */
export function floorLayBack(position: Vec3, forward: Vec3, clipId = 'clip.lie_back'): Placed {
  return { ...createAttachment({ type: 'floor' }, 'lay-back', { position: [position[0], 0, position[2]], normal: UP, forward: flat(forward) }), clipId };
}

/**
 * Sitting on the back of a man on all fours (stack anchor `back` on spine_02, seat height F 0.540 / M 0.589; measured
 * on preset.max her seat lands 1.5–2.2 cm above his back): yaw 90 faces his left, −90 his right, 0 rides toward his
 * head. Sideways she needs the feet-down leg mode (`character.fit.mode` 1, keyed by the caller), or Auto drapes her
 * legs 16–20 cm into him. A heavy man (weight ≥ 0.6) wants `offsetY` −0.06.
 */
export function onBack(manId: string, yawDeg: number, clipId = 'clip.sit_couch', offsetY = 0): Placed {
  const a = createAttachment({ type: 'character', id: manId }, 'sit', undefined, 'back');
  a.rotationDeg = { yaw: yawDeg, pitch: 0, roll: 0 };
  if (offsetY !== 0) a.offset = [0, offsetY, 0];
  return { ...a, clipId };
}

/**
 * Sitting on the face of a man lying on his back on the floor: map_stacking B1, an auto frame on his spine_01 so his
 * head stays free to lift (the sniff). `facing` 'feet' sits her facing his feet (the frame's normal is world up, no
 * yaw needed); 'crown' faces his head (her legs then clear his shoulders). `lift` raises her (m): about −0.02 is a light
 * squash the soft-tissue press absorbs, 0.12–0.15 hovers for the sniff (key `attachment.offset.y`, see the builder).
 * Keep it on the floor: on a mattress the lying Fit lifts his head into her seat.
 */
export function faceSit(manId: string, facing: 'feet' | 'crown' = 'feet', lift = -0.02, clipId = 'clip.sit_couch'): Placed {
  const forward: Vec3 = facing === 'feet' ? [0, -0.99, 0.141] : [0, 0.99, -0.141];
  const a = createAttachment({ type: 'character', id: manId }, 'sit', { position: [0, 0.608, 0.092], normal: [0, 0.141, 0.99], forward, bone: 'spine_01' });
  a.offset = [0, lift, 0];
  return { ...a, clipId };
}

/** A bed (or any yaw-only piece) as local ↔ world: the house bed is at (−0.37, 0, 2.95), yaw 90. */
export interface PieceSpace {
  world: (local: Vec3) => Vec3;
  local: (world: Vec3) => Vec3;
  /** A local direction (x, z) as a world floor direction. */
  dir: (local: Vec3) => Vec3;
}

export function pieceSpace(piece: PropEntity): PieceSpace {
  const yaw = piece.transform.rotationDeg[1] * DEG;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const p = piece.transform.position;
  return {
    world: ([x, y, z]) => [round(p[0] + x * c + z * s), round(p[1] + y), round(p[2] - x * s + z * c)],
    local: ([x, y, z]) => {
      const dx = x - p[0];
      const dz = z - p[2];
      return [round(dx * c - dz * s), round(y - p[1]), round(dx * s + dz * c)];
    },
    dir: ([x, , z]) => flat([x * c + z * s, 0, -x * s + z * c]),
  };
}

// Video lighting rigs (SPEC §34.3, LGT2): the rig fields of light entities and the motion every rig light evaluates
// at scene time t. A rig is a group of light entities that share `rig.id`; each member stays a normal light (edit,
// key, delete). Pure: no React, no three.js objects. Everything is a function of t (renders match playback).
import type { Id, Vec3 } from '../../../document/types.ts';
import { valueNoise } from '../lightEntity.ts';

export const RIG_TYPES = ['threePoint', 'tvGlow', 'sitcom', 'flashlight', 'party'] as const;
export type RigType = (typeof RIG_TYPES)[number];

export const RIG_LABELS: Readonly<Record<RigType, string>> = {
  threePoint: 'Three-point', tvGlow: 'TV glow', sitcom: 'Sitcom bright', flashlight: 'Flashlight / horror', party: 'Party',
};

export const RIG_HINTS: Readonly<Record<RigType, string>> = {
  threePoint: 'Key, fill and rim aimed at the selected character; the rig follows it',
  tvGlow: 'Dims the room and adds a flickering blue-white glow on the TV screen',
  sitcom: 'High-key: large soft key and fill plus a background wash',
  flashlight: "Everything off except a narrow spot in the selected character's hand",
  party: 'Colored spots sweeping slowly over a dimmed room',
};

/** Bone a three-point rig follows (the chest), and the hand of the flashlight. */
export const RIG_CHEST_BONE = 'spine_03';
export const RIG_HAND_BONE = 'hand_r';

/**
 * Stateless follow (like the camera follow of §25.3, without smoothing):
 * - `offset`: the light's `transform.position` is an offset (world axes) from the target point; it aims at the point.
 * - `hand`: the light sits at the target point (a hand bone) and shines along the character's facing, tilted down.
 */
export interface RigFollow {
  targetId: Id;
  bone?: string;
  mode: 'offset' | 'hand';
}

/** Party sweep: the spot aims at a point moving on a Lissajous path over the floor. */
export interface RigSweep {
  center: Vec3;
  /** Half extents of the path along world X and Z (m). */
  radius: [number, number];
  /** Cycles per second along X and Z. */
  freq: [number, number];
  /** Phase (radians). */
  phase: number;
}

export interface LightRig {
  /** Rig instance id, shared by its lights (not an entity id). */
  id: Id;
  type: RigType;
  /** 'key', 'fill', 'rim', 'screen', 'wash', 'beam', 'spot1'… */
  role: string;
  follow?: RigFollow;
  sweep?: RigSweep;
}

export const ROLE_LABELS: Readonly<Record<string, string>> = {
  key: 'Key', fill: 'Fill', rim: 'Rim', screen: 'TV screen', wash: 'Background wash', beam: 'Flashlight',
  spot1: 'Spot 1', spot2: 'Spot 2', spot3: 'Spot 3', spot4: 'Spot 4',
};

/** Roles that lead their rig (the Outliner lists the other members under it). */
const LEAD_ROLES: readonly string[] = ['key', 'screen', 'beam', 'spot1'];

export function isLeadRole(role: string): boolean {
  return LEAD_ROLES.includes(role);
}

/** The world point a swept spot aims at, at scene time t. */
export function sweepPoint(sweep: RigSweep, t: number): Vec3 {
  const tau = Math.PI * 2;
  return [
    sweep.center[0] + sweep.radius[0] * Math.sin(tau * sweep.freq[0] * t + sweep.phase),
    sweep.center[1],
    sweep.center[2] + sweep.radius[1] * Math.sin(tau * sweep.freq[1] * t + sweep.phase * 1.7 + Math.PI / 2),
  ];
}

/** The world point a following light sits at (`hand`) or is offset from (`offset`). */
export function followPosition(follow: RigFollow, target: Vec3, offset: Vec3): Vec3 {
  if (follow.mode === 'hand') return [target[0], target[1], target[2]];
  return [target[0] + offset[0], target[1] + offset[1], target[2] + offset[2]];
}

/** Where a `hand` light shines: the character's facing (+Z turned by yaw), tilted down by `tiltDeg`. */
export function handBeamDirection(yawDeg: number, tiltDeg = 12): Vec3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const tilt = (tiltDeg * Math.PI) / 180;
  const c = Math.cos(tilt);
  return [Math.sin(yaw) * c, -Math.sin(tilt), Math.cos(yaw) * c];
}

/**
 * TV glow hue drift (SPEC §34.3: slight hue shifts): a Kelvin offset in ±`amountK`, seeded noise over t, slower than
 * the brightness flicker.
 */
export function hueShiftK(amountK: number, speed: number, seed: number, t: number): number {
  if (amountK <= 0) return 0;
  return (valueNoise(seed + 977, t * Math.max(0.1, speed) * 0.35) * 2 - 1) * amountK;
}

/** Lights of a rig in a document, in order. */
export function rigMembers<E extends { kind: string; rig?: LightRig }>(entities: Readonly<Record<Id, E>>, order: readonly Id[], rigId: Id): Id[] {
  return order.filter((id) => {
    const e = entities[id];
    return e?.kind === 'light' && e.rig?.id === rigId;
  });
}

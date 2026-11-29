// His eyes, the session's POV (docs/GAME_PLAN.md §7.1: every position has one; off with Bare: world/sessionRun.ts
// togglePov refuses it). A lens that rides his eyes (the camera follow's point with no bone: the engine's eye position)
// with a small world offset that keeps it clear of his own head and of her, aimed at a point of the girl on him; a turn
// aims it at the next girl (`aimPov`). Never in the camera track: the session holds it while the player wants it.
import { offsetInWorld } from '../../../cameras/follow.ts';
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { cur, type StageInput } from './types.ts';

export interface PovAim {
  /** His eyes (world) as the stage places him: only the lens's first transform (the follow moves it from the start). */
  eyes: Vec3;
  /** Where the lens rides from his eyes (metres; world axes, or his own: +Z ahead of him, for a man who moves round). */
  offset: Vec3;
  space?: 'world' | 'target';
  /** Her bone the lens aims at (none: her eyes), and where it sits in the frame (−1…1, y up; none: the centre). */
  bone?: string;
  frame?: [number, number];
  /** The lens (mm): wide, she fills his view. */
  mm?: number;
  /** Roll (degrees): 180 where the look-at's world up would put his crown at the bottom of the frame. */
  roll?: number;
  /**
   * The world direction the frame's top leans toward (the look-at's up; none: world up). A lens that looks almost
   * straight up at her gives one, or the frame flips over as her head crosses above it (W6: his feet on the floor).
   */
  up?: Vec3;
}

export function povCamera(t: StageInput['t'], man: CharacterEntity, her: CharacterEntity, aim: PovAim): CameraEntity {
  const off = aim.space === 'target' ? offsetInWorld(aim.offset, 'target', man.transform.rotationDeg[1]) : aim.offset;
  const eye: Vec3 = [aim.eyes[0] + off[0], aim.eyes[1] + off[1], aim.eyes[2] + off[2]];
  const c = t.shotCamera('His eyes', eye, [her.transform.position[0], eye[1] + 0.3, her.transform.position[2] + 0.01], aim.mm ?? 20);
  c.aspect = '16:9';
  c.near = 0.03;
  if (aim.roll) c.rollDeg = aim.roll;
  c.follow = { targetId: man.id, offset: [...aim.offset], space: aim.space ?? 'world', smoothing: 0 };
  c.lookAt = { targetId: her.id, ...(aim.bone ? { bone: aim.bone } : {}), ...(aim.frame ? { frame: aim.frame } : {}), ...(aim.up ? { up: [...aim.up] as Vec3 } : {}) };
  return c;
}

/** A turn: his eyes on the girl now on him (after the load the document is frozen: the live draft's lens). */
export function aimPov(t: StageInput['t'], pov: CameraEntity | null, her: CharacterEntity): void {
  if (!pov) return;
  const c = cur(t, pov);
  if (c.lookAt) c.lookAt = { ...c.lookAt, targetId: her.id };
}

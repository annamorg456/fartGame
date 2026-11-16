// What of a character's own body its hands rest on (follow-up #44): the tops of its level thighs (a seated, kneeling
// or crouching body) and, lying on the back, its belly, by the morphed surface estimates (interaction/fit/
// thighSurface.ts, bellySurface.ts; the proxy capsules sit 2–7 cm inside the flesh there). The hands lift a hand sunk
// into its own thigh or belly out of it, and never take the seat under the thighs for a table. No React.
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { bellySurfaceAt } from '../../interaction/fit/bellySurface.ts';
import { thighIsLevel, type ThighPoint, thighSurfaceAt } from '../../interaction/fit/thighSurface.ts';
import type { Vec3 } from '../../interaction/fit/support.ts';
import { Vector3 } from 'three';

export interface OwnThigh {
  hip: Vec3;
  knee: Vec3;
  radius: number;
}

const v = new Vector3();
const at = (runtime: CharacterRuntime, bone: string): Vec3 | null => {
  const node = runtime.boneWorld(bone);
  if (!node) return null;
  node.getWorldPosition(v);
  return [v.x, v.y, v.z];
};

/** The character's level thighs (world joints, proxy radius); none while it stands or walks (thighs upright). */
export function ownThighs(runtime: CharacterRuntime): OwnThigh[] {
  const out: OwnThigh[] = [];
  const capsules = runtime.proxy.capsules();
  for (const side of ['l', 'r'] as const) {
    const hip = at(runtime, `thigh_${side}`);
    const knee = at(runtime, `calf_${side}`);
    const radius = capsules.find((c) => c.id === `thigh_${side}`)?.radius;
    if (hip && knee && radius && thighIsLevel(hip, knee)) out.push({ hip, knee, radius });
  }
  return out;
}

/** The highest thigh top straight above or below (x, z) (world), or null when the point is over neither thigh. */
export function thighTopAt(thighs: readonly OwnThigh[], scale: number, x: number, z: number): ThighPoint | null {
  let best: ThighPoint | null = null;
  for (const t of thighs) {
    const p = thighSurfaceAt(t.hip, t.knee, t.radius, scale, x, z);
    if (p && (!best || p.y > best.y)) best = p;
  }
  return best;
}

/** A body lying on its back: its pelvis → neck joint line (world) and the abdomen capsule's radius. */
export interface OwnBelly {
  pelvis: Vec3;
  neck: Vec3;
  radius: number;
}

/**
 * How the body lies, read from the skeleton (a bed action lies a free character down without an attachment): 'back'
 * with the pelvis → neck line within 30° of level and the chest facing up, 'down' level any other way, else null.
 */
export function lyingOf(runtime: CharacterRuntime): 'back' | 'down' | null {
  const pelvis = at(runtime, 'pelvis');
  const neck = at(runtime, 'neck_01');
  const l = at(runtime, 'thigh_l');
  const r = at(runtime, 'thigh_r');
  if (!pelvis || !neck || !l || !r) return null;
  const up: Vec3 = [neck[0] - pelvis[0], neck[1] - pelvis[1], neck[2] - pelvis[2]];
  const left: Vec3 = [l[0] - r[0], l[1] - r[1], l[2] - r[2]];
  const ul = Math.hypot(up[0], up[1], up[2]);
  if (ul < 1e-6 || Math.abs(up[1]) / ul > 0.5) return null;
  // The chest faces left × up (the body's forward).
  const forward: Vec3 = [left[1] * up[2] - left[2] * up[1], left[2] * up[0] - left[0] * up[2], left[0] * up[1] - left[1] * up[0]];
  const fl = Math.hypot(forward[0], forward[1], forward[2]);
  return fl > 1e-9 && forward[1] / fl > 0.7 ? 'back' : 'down';
}

/** The belly of a body lying on its back (null when a joint or the abdomen capsule is missing). */
export function ownBelly(runtime: CharacterRuntime): OwnBelly | null {
  const pelvis = at(runtime, 'pelvis');
  const neck = at(runtime, 'neck_01');
  const radius = runtime.proxy.capsules().find((c) => c.id === 'spine')?.radius;
  return pelvis && neck && radius ? { pelvis, neck, radius } : null;
}

/** A character's own resting surface under (x, z): its level thighs, else its belly when lying (null: neither). */
export function ownTopAt(thighs: readonly OwnThigh[], belly: OwnBelly | null, scale: number, x: number, z: number): ThighPoint | null {
  if (thighs.length) return thighTopAt(thighs, scale, x, z);
  return belly ? bellySurfaceAt(belly.pelvis, belly.neck, belly.radius, x, z) : null;
}

// Per-frame solve of one garment chain (QR9, SPEC §43.9). Three versions of the chain meet here:
// - skinned: the rest nodes skinned like the garment around them (what is drawn without cloth motion: skirt panels
//   follow the thighs, sit/lie correctives drape it over the lap);
// - hung: the rest nodes carried rigidly by the drive bone (the pelvis for skirts and coats, the lower spine for hems,
//   the chain root for ties), the cloth as it would hang from the hips;
// - solved: the target = hung mixed toward skinned by `follow` (1 while sitting or lying: the correctives win) + the
//   spring lag of the hung chain + gravity (segments go back to their modelled elevation after a tilt) + wind and fart
//   gusts, then HAIR1's chain solve: lengths from the root, nodes out of the legs, hips and the contact primitives,
//   never pushed further out of an own capsule than the skinned node is (the rest look never changes).
// The shader then maps every vertex from the skinned chain to the solved one (bone k: rotation + translation).
// Gusts: another character's fart pushes a garment within reach like it pushes hair (gustAt at the garment); the own
// fart puffs the own skirt or coat out along the gas. Pure.
import { gustAt, gustEnvelope, type GustInput } from '../hair/gusts.ts';
import { add, addScaled, arcQuat, length, normalize, type Quat, rotate, scale, sub, type Vec3 } from '../hair/vec.ts';
import { CLOTH_BONES, CLOTH_NODES } from './clothChains.ts';

export interface ChainState {
  skinned: readonly Vec3[];
  hung: readonly Vec3[];
  /** Spring lag of the hung nodes (world). */
  lag: readonly Vec3[];
  /** Rest elevation of each segment (asin of the rest direction's y). */
  elevations: readonly number[];
}

export interface ChainDrive {
  /** 0 = hang from the drive bone, 1 = follow the skinned garment. */
  follow: number;
  gravity: number;
  /** Wind + gusts (world), already × the profile's response and the amount. */
  blow: Vec3;
}

/** How much node k (0 = root) responds to lag, gravity and wind. */
export const clothFlex = (k: number): number => Math.pow(k / CLOTH_BONES, 1.1);

/** Total rest length of a chain's nodes. */
export function chainLength(nodes: readonly Vec3[]): number {
  let sum = 0;
  for (let k = 1; k < nodes.length; k++) sum += length(sub(nodes[k]!, nodes[k - 1]!));
  return sum;
}

/** Target positions of every node (world). */
export function chainTargets(state: ChainState, drive: ChainDrive): Vec3[] {
  const { skinned, hung, lag, elevations } = state;
  const L = Math.max(0.02, chainLength(hung));
  const follow = Math.min(1, Math.max(0, drive.follow));
  const gravity = drive.gravity * (1 - follow);
  // Gravity on the hung chain: each segment keeps its heading and goes back to its modelled elevation.
  const eq: Vec3[] = [hung[0]!];
  for (let k = 0; k < CLOTH_BONES; k++) {
    const d = sub(hung[k + 1]!, hung[k]!);
    const len = length(d);
    const horizontal = Math.hypot(d[0], d[2]);
    const heading: Vec3 = horizontal > 1e-4 ? [d[0] / horizontal, 0, d[2] / horizontal] : [0, 0, 1];
    const e = elevations[k] ?? -Math.PI / 2;
    eq.push(addScaled(eq[k]!, normalize([heading[0] * Math.cos(e), Math.sin(e), heading[2] * Math.cos(e)]), len));
  }
  const out: Vec3[] = [];
  for (let k = 0; k < CLOTH_NODES; k++) {
    const f = clothFlex(k);
    const h = hung[k] ?? hung[hung.length - 1]!;
    let p = add(h, scale(sub(skinned[k] ?? h, h), follow));
    p = add(p, lag[k] ?? [0, 0, 0]);
    p = addScaled(p, sub(eq[k]!, h), gravity * Math.pow(f, 0.7));
    p = addScaled(p, drive.blow, f * L);
    out.push(p);
  }
  return out;
}

/** Bone k of a solved chain: the rotation taking the skinned segment onto the solved one, and the translation after it. */
export function chainBones(skinned: readonly Vec3[], solved: readonly Vec3[]): Array<{ q: Quat; t: Vec3 }> {
  const out: Array<{ q: Quat; t: Vec3 }> = [];
  for (let k = 0; k < CLOTH_BONES; k++) {
    const q = arcQuat(sub(skinned[k + 1]!, skinned[k]!), sub(solved[k + 1]!, solved[k]!));
    out.push({ q, t: sub(solved[k]!, rotate(q, skinned[k]!)) });
  }
  return out;
}

/** CPU mirror of the shader: a vertex at world point p, at u along the chain (0 root … 1 hem), moved by the bones. */
export function moveOnChain(p: Vec3, u: number, bones: ReadonlyArray<{ q: Quat; t: Vec3 }>, rootFade: number): Vec3 {
  const s = Math.min(1, Math.max(0, u)) * CLOTH_BONES - 0.5;
  const k0 = Math.min(CLOTH_BONES - 1, Math.max(0, Math.floor(s)));
  const k1 = Math.min(k0 + 1, CLOTH_BONES - 1);
  const f = Math.min(1, Math.max(0, s - k0));
  const b0 = bones[k0]!;
  const b1 = bones[k1]!;
  const m0 = add(rotate(b0.q, p), b0.t);
  const m1 = add(rotate(b1.q, p), b1.t);
  const moved: Vec3 = [m0[0] + (m1[0] - m0[0]) * f, m0[1] + (m1[1] - m0[1]) * f, m0[2] + (m1[2] - m0[2]) * f];
  const x = Math.min(1, Math.max(0, u / Math.max(1e-4, rootFade)));
  const fade = x * x * (3 - 2 * x);
  return [p[0] + (moved[0] - p[0]) * fade, p[1] + (moved[1] - p[1]) * fade, p[2] + (moved[2] - p[2]) * fade];
}

/** How strongly a gust pushes clothes relative to hair (heavier, but a bigger surface). */
export const CLOTH_GUST = 0.6;

/** Another character's fart at a garment point (world vector, about 0–1.2). */
export function clothGustAt(g: GustInput, point: Vec3, t: number): Vec3 {
  return scale(gustAt(g, point, t), CLOTH_GUST);
}

/**
 * The own fart under a skirt or coat: the cloth puffs out along the gas (the event's direction, with a lift) while
 * the gust holds, then rings out. World vector.
 */
export function selfClothGust(g: GustInput, t: number): Vec3 {
  if (g.strength <= 0) return [0, 0, 0];
  const env = gustEnvelope(t - g.t, g.size);
  if (env === 0) return [0, 0, 0];
  const dir = normalize(add(normalize(g.direction, [0, 0, -1]), [0, 0.35, 0]), [0, 1, 0]);
  return scale(dir, 0.35 * g.strength * Math.sqrt(Math.max(0.25, g.size)) * env);
}

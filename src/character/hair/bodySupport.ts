// Follow-up #62 ("a face-sitting girl whose back is arched forward has hair hanging straight down through her body"):
// gravity that respects the body. The hair's gravity term (HairMotion.write) turns every chain segment back to its
// modelled elevation, so under a level head the strands hang straight down wherever the torso went: with the back
// leaning forward under them (a face-sit, all fours, bending over) that line runs through the back. Real hair comes
// to rest on the back there, which is where the hair as skinned already lies. So while the torso leans forward
// (torsoLean, fading in from LEAN_FROM to LEAN_FULL degrees):
//  - a node whose skinned position is within SUPPORT_REACH of the own torso (pelvis, spine, chest proxies and the
//    shoulder girdle) loses the part of the gravity pull that points into the body, and the more the pull presses it
//    onto the body the more of the rest (hair pressed onto the back stays where it lies instead of sliding round the
//    ribs, which the chain sheet cannot follow);
//  - the chain collision holds those nodes at the skinned hair's distance from the proxies (collide.ts `reach`).
// Upright (under LEAN_FROM), leaning back and lying on the back nothing changes: the solve is the one before
// follow-up #62, bit for bit. Pure.
import type { Capsule } from '../proxy/capsules.ts';
import { type HairObstacle, obstacleDistance } from './collide.ts';
import { addScaled, normalize, smoothstep, type Vec3 } from './vec.ts';

/** QA A/B (tools/hairCheck.ts --old and --compare, the tests): off = the solver before follow-up #62. Never switched by the app. */
export const bodySupport = { on: true };

/** Forward lean of the torso (degrees) where the support starts, and from where it is complete. */
export const LEAN_FROM = 5;
export const LEAN_FULL = 8;
/** Skinned hair within this distance (m) of a support proxy's surface counts as lying on it; full hold up to FULL. */
export const SUPPORT_REACH = 0.14;
export const SUPPORT_FULL = 0.08;
/** Share of the pull that points into the body (0-1) from which the rest of the pull is held too, and held fully. */
const PRESS: readonly [number, number] = [0.15, 0.6];
/** The shoulder girdle's radius as a share of the chest proxy's. */
const SHOULDER = 0.62;

const RAD = Math.PI / 180;

/**
 * Forward lean of a posed torso (degrees) from its proxy capsules: how far the chest's front dips below the horizon
 * (0 upright, 90 on all fours or lying face down, negative leaning back or lying on the back). The front is the
 * shoulder line (her right to her left) × the spine (spine_01 up to the neck). 0 when a capsule is missing.
 */
export function torsoLean(by: ReadonlyMap<string, Capsule>): number {
  const l = by.get('upperarm_l');
  const r = by.get('upperarm_r');
  const spine = by.get('spine');
  const chest = by.get('chest');
  if (!l || !r || !spine || !chest) return 0;
  const ax = l.a[0] - r.a[0];
  const ay = l.a[1] - r.a[1];
  const az = l.a[2] - r.a[2];
  const ux = chest.b[0] - spine.a[0];
  const uy = chest.b[1] - spine.a[1];
  const uz = chest.b[2] - spine.a[2];
  // y of across × up, over the length of the whole cross product.
  const fx = ay * uz - az * uy;
  const fy = az * ux - ax * uz;
  const fz = ax * uy - ay * ux;
  const len = Math.hypot(fx, fy, fz);
  return len > 1e-9 ? Math.asin(Math.max(-1, Math.min(1, -fy / len))) / RAD : 0;
}

/** How much (0-1) a torso leaning forward by `lean` degrees carries the hair on its back. */
export const supportAt = (lean: number): number => (bodySupport.on ? smoothstep(Math.sin(LEAN_FROM * RAD), Math.sin(LEAN_FULL * RAD), Math.sin(Math.max(0, Math.min(90, lean)) * RAD)) : 0);

/**
 * The support obstacles of a torso carrying its hair with weight `hold` (> 0), by id: the spine and chest proxies
 * (with the sink the hair collision gives them), the pelvis proxy and the shoulder girdle (shoulder to shoulder).
 */
export function supportObstacles(by: ReadonlyMap<string, Capsule>, hold: number, sink: number): Map<string, HairObstacle> {
  const out = new Map<string, HairObstacle>();
  for (const id of ['chest', 'spine']) {
    const c = by.get(id);
    if (c) out.set(id, { kind: 'capsule', a: c.a, b: c.b, radius: c.radius, own: true, sink, reach: SUPPORT_REACH, hold });
  }
  const pelvis = by.get('pelvis');
  if (pelvis) out.set('pelvis', { kind: 'capsule', a: pelvis.a, b: pelvis.b, radius: pelvis.radius, own: true, reach: SUPPORT_REACH, hold, loose: true });
  const l = by.get('upperarm_l');
  const r = by.get('upperarm_r');
  const chest = by.get('chest');
  if (l && r && chest) out.set('shoulders', { kind: 'capsule', a: l.a, b: r.a, radius: chest.radius * SHOULDER, own: true, reach: SUPPORT_REACH, hold, loose: true });
  return out;
}

/** Follow-up #47: how deep (m) a long-hair node may stay inside the own back, chest or arms. */
export const BODY_SINK = 0.03;

/**
 * What the chains of a character collide with this frame: the own head, neck, chest, back and shoulders (never deeper
 * than the rigid hair, the body at most BODY_SINK), then the contact primitives; and the supports among them (empty
 * while the torso carries nothing).
 */
export function hairObstacles(capsules: readonly Capsule[], contacts: readonly { kind: string; point: Vec3; normal: Vec3; radius: number; extent: number }[]): { obstacles: HairObstacle[]; supports: HairObstacle[]; hold: number } {
  const by = new Map(capsules.map((c) => [c.id, c]));
  const hold = supportAt(torsoLean(by));
  const support = hold > 0 ? supportObstacles(by, hold, BODY_SINK) : null;
  const out: HairObstacle[] = [];
  const head = by.get('head');
  const chest = by.get('chest');
  if (head) out.push({ kind: 'capsule', a: head.a, b: head.b, radius: head.radius, own: true });
  if (head && chest) out.push({ kind: 'capsule', a: chest.b, b: head.a, radius: head.radius * 0.55, own: true });
  // Follow-up #47: long hair never stays more than BODY_SINK inside the back, chest or arms, even when the head
  // carries the rigid hair deeper (tilted back, bent forward); the head and neck keep the rigid cap.
  for (const id of ['chest', 'spine', 'upperarm_l', 'upperarm_r']) {
    const c = by.get(id);
    if (c) out.push(support?.get(id) ?? { kind: 'capsule', a: c.a, b: c.b, radius: c.radius, own: true, sink: BODY_SINK });
  }
  for (const id of ['pelvis', 'shoulders']) {
    const o = support?.get(id);
    if (o) out.push(o);
  }
  for (const c of contacts) {
    out.push(c.kind === 'plane'
      ? { kind: 'plane', point: c.point, normal: c.normal, extent: c.extent }
      : { kind: 'sphere', center: c.point, radius: c.radius, own: false });
  }
  return { obstacles: out, supports: support ? [...support.values()] : [], hold };
}

/**
 * The gravity displacements of one chain (`pulls`, root first; `rigid` = its skinned nodes) without what the supports
 * take out of them, and how much the chain is held (0-1). A node lying on a support loses the pull into it and, the
 * more the pull presses it on, the rest; the nodes above a held node (toward the root) are held as much: a strand
 * pinned on the back does not swing between the head and where it lies.
 */
function supportedChain(pulls: readonly Vec3[], rigid: readonly Vec3[], supports: readonly HairObstacle[], hold: number): { pulls: Vec3[]; held: number } {
  const out: Vec3[] = [];
  const held: number[] = [];
  for (let k = 0; k < pulls.length; k++) {
    let g = pulls[k]!;
    let h = 0;
    for (const o of supports) {
      const d = obstacleDistance(rigid[k]!, o);
      const w = (1 - smoothstep(SUPPORT_FULL, SUPPORT_REACH, d.s)) * hold;
      if (w <= 0) continue;
      const into = g[0] * d.n[0] + g[1] * d.n[1] + g[2] * d.n[2];
      if (into >= 0) continue;
      const pressed = w * smoothstep(PRESS[0], PRESS[1], -into / Math.max(Math.hypot(g[0], g[1], g[2]), 1e-9));
      g = [(g[0] - d.n[0] * into * w) * (1 - pressed), (g[1] - d.n[1] * into * w) * (1 - pressed), (g[2] - d.n[2] * into * w) * (1 - pressed)];
      h = Math.max(h, pressed);
    }
    out.push(g);
    held.push(h);
  }
  let below = 0;
  for (let k = pulls.length - 1; k >= 0; k--) {
    if (below > 0) out[k] = scaled(out[k]!, 1 - below);
    below = Math.max(below, held[k]!);
  }
  return { pulls: out, held: below };
}

const scaled = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];

/**
 * Every chain's gravity displacements (chain-major; `rigid` = the skinned nodes, `sectors[c]` = chain c's azimuth
 * sector of `sectorCount`) with the torso's support taken out (supportedChain). The chains in the sectors next to a
 * held chain are held as much: the hair between two chains is skinned to both, so a lock beside hair that lies on the
 * back stays with it instead of pulling the sheet between them through the shoulder.
 */
export function supportedPulls(pulls: readonly (readonly Vec3[])[], rigid: readonly (readonly Vec3[])[], sectors: readonly number[], sectorCount: number,
  supports: readonly HairObstacle[], hold: number): Vec3[][] {
  const own = pulls.map((p, c) => supportedChain(p, rigid[c]!, supports, hold));
  const n = Math.max(1, sectorCount);
  return own.map((chain, c) => {
    let beside = 0;
    own.forEach((other, o) => {
      const gap = Math.abs(sectors[o]! - sectors[c]!);
      if (o !== c && (gap === 1 || gap === n - 1)) beside = Math.max(beside, other.held);
    });
    return beside > 0 ? chain.pulls.map((g) => scaled(g, 1 - beside)) : chain.pulls;
  });
}

/**
 * The hang of one chain (gravity, HAIR1): every segment keeps its heading but goes back to its modelled elevation
 * (`eq`: hangs again after a tilt), and the chain straight down from its root (`down`, the straighten move).
 */
export function hangOf(rigid: readonly Vec3[], elevations: readonly number[] | undefined, fwd: Vec3): { eq: Vec3[]; down: Vec3[] } {
  const eq: Vec3[] = [rigid[0]!];
  const down: Vec3[] = [rigid[0]!];
  for (let k = 0; k + 1 < rigid.length; k++) {
    const d: Vec3 = [rigid[k + 1]![0] - rigid[k]![0], rigid[k + 1]![1] - rigid[k]![1], rigid[k + 1]![2] - rigid[k]![2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    const horizontal = Math.hypot(d[0], d[2]);
    const heading: Vec3 = horizontal > 1e-4 ? [d[0] / horizontal, 0, d[2] / horizontal] : [fwd[0], 0, fwd[2]];
    const e = elevations?.[k] ?? -Math.PI / 2;
    eq.push(addScaled(eq[k]!, normalize([heading[0] * Math.cos(e), Math.sin(e), heading[2] * Math.cos(e)]), len));
    down.push(addScaled(down[k]!, [0, -1, 0], len));
  }
  return { eq, down };
}

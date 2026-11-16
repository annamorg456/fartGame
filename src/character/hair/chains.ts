// Guide chains of a hair style (HAIR1, SPEC §42), derived at load from the hair geometry instead of a pipeline rig:
// the hair is split into sectors around the skull's vertical axis; in each sector the strand distance
// d = |p − skull centre| − skull radius orders the vertices from the scalp to the tips, and the chain's nodes are the
// centroids of the vertices at evenly spaced strand distances. Sectors whose hair is too short get no chain. Every
// vertex is then skinned to the two chains around its azimuth by its strand distance (attribute `ssHairChain`), so the
// root stays on the head and the tips follow the chain. Pure: no three.js.
import type { HairStyleMotion } from './styleMotion.ts';
import { length, sub, type Vec3 } from './vec.ts';

export const MAX_CHAINS = 16;
export const CHAIN_BONES = 4;
export const CHAIN_NODES = CHAIN_BONES + 1;
export const HAIR_CHAIN_ATTRIBUTE = 'ssHairChain';

export interface Skull {
  center: Vec3;
  radius: number;
}

export interface ChainRest {
  /** Sector index: azimuth sector × 2π / sectors, 0 = the face (+Z), around +Y. */
  sector: number;
  /** Rest nodes (the geometry's space), root first. */
  nodes: Vec3[];
  /** Strand distance (m) the chain spans: a vertex at d sits at u = d / span × CHAIN_BONES along it. */
  span: number;
  /** Per node: the hair vertex nearest to it (its skin weights skin the node). */
  anchors: number[];
}

export interface HairRigData {
  chains: ChainRest[];
  /** Per vertex (4 floats): chain A (−1 = none), chain B (−1 = none), weight of B, strand distance d (m). */
  attribute: Float32Array;
}

const TAU = Math.PI * 2;

export function strandDistance(p: Vec3, skull: Skull): number {
  return Math.max(0, length(sub(p, skull.center)) - skull.radius);
}

/** Azimuth around the skull's vertical axis in [0, 2π), 0 = +Z (the face), π/2 = +X. */
export function azimuth(p: Vec3, skull: Skull): number {
  const a = Math.atan2(p[0] - skull.center[0], p[2] - skull.center[2]);
  return a < 0 ? a + TAU : a;
}

/**
 * The skull from the body: the head joint and the top of the head (highest vertex skinned to the head), in the
 * body's space. Like fit_hair.py's hat masks: centre at 55 % of the way up, at the depth of the upper head.
 */
export function skullFrom(headJoint: Vec3, headTop: number, upperHeadZ: number): Skull {
  const h = Math.max(0.12, headTop - headJoint[1]);
  return { center: [headJoint[0], headJoint[1] + 0.55 * h, upperHeadZ], radius: 0.45 * h };
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
}

const at = (positions: ArrayLike<number>, i: number): Vec3 => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];

/** One sector's chain, or null when its hair is shorter than `minLength`. */
function sectorChain(positions: ArrayLike<number>, members: number[], d: Float32Array, sector: number, minLength: number): ChainRest | null {
  if (members.length < 8) return null;
  const span = quantile(members.map((i) => d[i]!), 0.95);
  if (span < minLength) return null;
  const sums: Array<{ p: Vec3; n: number }> = Array.from({ length: CHAIN_NODES }, () => ({ p: [0, 0, 0] as Vec3, n: 0 }));
  for (const i of members) {
    // Nearest node by strand distance (the few vertices past the 95th percentile join the tip).
    const s = sums[Math.min(CHAIN_BONES, Math.round((d[i]! / span) * CHAIN_BONES))]!;
    s.p[0] += positions[i * 3]!;
    s.p[1] += positions[i * 3 + 1]!;
    s.p[2] += positions[i * 3 + 2]!;
    s.n++;
  }
  const nodes: Array<Vec3 | null> = sums.map((s) => (s.n ? [s.p[0] / s.n, s.p[1] / s.n, s.p[2] / s.n] : null));
  if (!nodes[0]) {
    // No scalp vertex in the sector: the vertex closest to the skull roots the chain.
    let best = members[0]!;
    for (const i of members) if (d[i]! < d[best]!) best = i;
    nodes[0] = at(positions, best);
  }
  // Gaps (a ponytail leaves the head with no hair in between) are filled linearly; a missing tip continues the chain.
  for (let k = 1; k < CHAIN_NODES; k++) {
    if (nodes[k]) continue;
    let next = k + 1;
    while (next < CHAIN_NODES && !nodes[next]) next++;
    const a = nodes[k - 1]!;
    if (next < CHAIN_NODES) {
      const b = nodes[next]!;
      const t = 1 / (next - k + 1);
      nodes[k] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    } else {
      const prev = k >= 2 ? nodes[k - 2]! : [a[0], a[1] + span / CHAIN_BONES, a[2]] as Vec3;
      nodes[k] = [2 * a[0] - prev[0], 2 * a[1] - prev[1], 2 * a[2] - prev[2]];
    }
  }
  const full = nodes as Vec3[];
  const anchors = full.map((node) => {
    let best = members[0]!;
    let bestD = Infinity;
    for (const i of members) {
      const dx = positions[i * 3]! - node[0];
      const dy = positions[i * 3 + 1]! - node[1];
      const dz = positions[i * 3 + 2]! - node[2];
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    }
    return best;
  });
  return { sector, nodes: full, span, anchors };
}

/** Chains and per-vertex chain weights of a style (no chains unless the style's rig is `chains`). */
export function buildHairRig(positions: ArrayLike<number>, skull: Skull, motion: Pick<HairStyleMotion, 'rig' | 'sectors' | 'minLength'>): HairRigData {
  const count = Math.floor(positions.length / 3);
  const d = new Float32Array(count);
  const theta = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = at(positions, i);
    d[i] = strandDistance(p, skull);
    theta[i] = azimuth(p, skull);
  }
  const attribute = new Float32Array(count * 4);
  const chains: ChainRest[] = [];
  const sectors = Math.max(1, Math.min(MAX_CHAINS, Math.round(motion.sectors)));
  const step = TAU / sectors;
  if (motion.rig === 'chains') {
    const members: number[][] = Array.from({ length: sectors }, () => []);
    for (let i = 0; i < count; i++) members[Math.round(theta[i]! / step) % sectors]!.push(i);
    const chainOf = new Array<number>(sectors).fill(-1);
    for (let s = 0; s < sectors; s++) {
      const chain = sectorChain(positions, members[s]!, d, s, motion.minLength);
      if (!chain) continue;
      chainOf[s] = chains.length;
      chains.push(chain);
    }
    for (let i = 0; i < count; i++) {
      const x = theta[i]! / step;
      const j0 = Math.floor(x) % sectors;
      const j1 = (j0 + 1) % sectors;
      attribute.set([chainOf[j0]!, chainOf[j1]!, x - Math.floor(x), d[i]!], i * 4);
    }
  } else {
    for (let i = 0; i < count; i++) attribute.set([-1, -1, 0, d[i]!], i * 4);
  }
  return { chains, attribute };
}

/** The point a wobble style swings around: centroid of the vertices beyond `from` (m from the skin), and its nearest vertex. */
export function wobbleAnchor(positions: ArrayLike<number>, hairDist: ArrayLike<number>, from: number): { point: Vec3; anchor: number } | null {
  const count = Math.floor(positions.length / 3);
  const sum: Vec3 = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < count; i++) {
    if ((hairDist[i] ?? 0) < from) continue;
    sum[0] += positions[i * 3]!;
    sum[1] += positions[i * 3 + 1]!;
    sum[2] += positions[i * 3 + 2]!;
    n++;
  }
  if (!n) return null;
  const point: Vec3 = [sum[0] / n, sum[1] / n, sum[2] / n];
  let anchor = 0;
  let best = Infinity;
  for (let i = 0; i < count; i++) {
    if ((hairDist[i] ?? 0) < from) continue;
    const dd = (positions[i * 3]! - point[0]) ** 2 + (positions[i * 3 + 1]! - point[1]) ** 2 + (positions[i * 3 + 2]! - point[2]) ** 2;
    if (dd < best) {
      best = dd;
      anchor = i;
    }
  }
  return { point, anchor };
}

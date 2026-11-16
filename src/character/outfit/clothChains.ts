// Spring chains of a garment (QR9, SPEC §43.9), derived at load from the garment geometry (HAIR1's method; no pipeline
// rig): a **ring** of chains around the hips for skirts, dresses, coat tails and loose hems (the vertices below a root
// height split into azimuth sectors; each sector's chain runs from the root height down to its hem), and **dangles**
// for small hanging pieces (swim tie tails and bow loops, a zipper pull: connected pieces below a size, hanging from
// their top). Each chain has CLOTH_NODES nodes at even heights; every vertex below the root is linked to the two ring
// chains around its azimuth (or to its dangle). Along a chain the shader finds a vertex's place from its rest height:
// u = (rootY − y) / span, so only the chain index pair and the blend are stored per vertex. Pure: no three.js.
import type { ClothProfile, DangleSpec, RingSpec } from './clothProfiles.ts';

export type Vec3 = [number, number, number];

export const CLOTH_BONES = 3;
export const CLOTH_NODES = CLOTH_BONES + 1;

export interface ClothChainRest {
  kind: 'ring' | 'dangle';
  /** Rest nodes (bind space), root first, at rootY − k / CLOTH_BONES × span. */
  nodes: Vec3[];
  /** Per node: the garment vertex nearest to it (its skin weights skin the node). */
  anchors: number[];
  rootY: number;
  span: number;
  /** The motion fades in over this share of u from the root. */
  rootFade: number;
}

export interface GarmentClothRig {
  chains: ClothChainRest[];
  /** Per vertex: local chain A (−1 none), local chain B (−1 none), weight of B. */
  links: Float32Array;
}

export interface ClothRigInput {
  /** Rest positions (bind space, 3 floats per vertex). */
  positions: ArrayLike<number>;
  /** Triangle indices (null = non-indexed). */
  index: ArrayLike<number> | null;
  /** `_zone` per vertex (SWIM1; null = all fabric). */
  zone: ArrayLike<number> | null;
  /** Per vertex: skin weight on arm bones (sleeves never join a ring); null = none. */
  armWeight: ArrayLike<number> | null;
  /** Rest joint heads (bind space). */
  joints: Readonly<Record<string, Vec3>>;
  profile: ClothProfile;
  /** Most chains the garment may use (its category block). */
  maxChains: number;
}

const TAU = Math.PI * 2;

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
}

const at = (p: ArrayLike<number>, i: number): Vec3 => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];

/**
 * A chain over `members` hanging from `rootY` with `span`: nodes at even heights, x/z from the centroid of the members
 * nearest each height (gaps filled from the neighbours), anchors = the nearest member.
 */
export function chainOver(positions: ArrayLike<number>, members: readonly number[], rootY: number, span: number,
  kind: ClothChainRest['kind'], rootFade: number): ClothChainRest {
  const sums = Array.from({ length: CLOTH_NODES }, () => ({ x: 0, z: 0, n: 0 }));
  for (const i of members) {
    const u = Math.min(1, Math.max(0, (rootY - positions[i * 3 + 1]!) / span));
    const s = sums[Math.round(u * CLOTH_BONES)]!;
    s.x += positions[i * 3]!;
    s.z += positions[i * 3 + 2]!;
    s.n++;
  }
  const xz: Array<[number, number] | null> = sums.map((s) => (s.n ? [s.x / s.n, s.z / s.n] : null));
  for (let k = 0; k < CLOTH_NODES; k++) {
    if (xz[k]) continue;
    let prev = k - 1;
    while (prev >= 0 && !xz[prev]) prev--;
    let next = k + 1;
    while (next < CLOTH_NODES && !xz[next]) next++;
    const a = prev >= 0 ? xz[prev]! : null;
    const b = next < CLOTH_NODES ? xz[next]! : null;
    if (a && b) {
      const t = (k - prev) / (next - prev);
      xz[k] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    } else {
      xz[k] = a ?? b ?? [0, 0];
    }
  }
  const nodes = xz.map((p, k): Vec3 => [p![0], rootY - (k / CLOTH_BONES) * span, p![1]]);
  const anchors = nodes.map((node) => {
    let best = members[0] ?? 0;
    let bestD = Infinity;
    for (const i of members) {
      const dx = positions[i * 3]! - node[0];
      const dy = positions[i * 3 + 1]! - node[1];
      const dz = positions[i * 3 + 2]! - node[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  });
  return { kind, nodes, anchors, rootY, span, rootFade };
}

/** Ring axis: the centroid (x, z) of the vertices within 3 cm of the root height, else the pelvis. */
function ringAxis(positions: ArrayLike<number>, rootY: number, joints: ClothRigInput['joints']): [number, number] {
  let x = 0;
  let z = 0;
  let n = 0;
  const count = Math.floor(positions.length / 3);
  for (let i = 0; i < count; i++) {
    if (Math.abs(positions[i * 3 + 1]! - rootY) > 0.03) continue;
    x += positions[i * 3]!;
    z += positions[i * 3 + 2]!;
    n++;
  }
  if (n >= 8) return [x / n, z / n];
  const pelvis = joints.pelvis ?? [0, 0, 0];
  return [pelvis[0], pelvis[2]];
}

/** Azimuth around the ring axis in [0, 2π), 0 = the front (+Z), π/2 = the body's left (+X). */
export function ringAzimuth(x: number, z: number, axis: readonly [number, number]): number {
  const a = Math.atan2(x - axis[0], z - axis[1]);
  return a < 0 ? a + TAU : a;
}

function buildRing(input: ClothRigInput, spec: RingSpec, taken: Uint8Array, rig: GarmentClothRig): void {
  const { positions, armWeight, joints, profile } = input;
  const rootY = (joints[spec.joint]?.[1] ?? joints.pelvis?.[1] ?? 0.9) + spec.offset;
  const axis = ringAxis(positions, rootY, joints);
  const sectors = Math.max(3, Math.min(spec.sectors, input.maxChains - rig.chains.length));
  if (input.maxChains - rig.chains.length < 3) return;
  const step = TAU / sectors;
  const count = Math.floor(positions.length / 3);
  const members: number[][] = Array.from({ length: sectors }, () => []);
  const below: number[] = [];
  for (let i = 0; i < count; i++) {
    if (taken[i] || positions[i * 3 + 1]! >= rootY || (armWeight?.[i] ?? 0) >= 0.5) continue;
    below.push(i);
    members[Math.round(ringAzimuth(positions[i * 3]!, positions[i * 3 + 2]!, axis) / step) % sectors]!.push(i);
  }
  const chainOf = new Array<number>(sectors).fill(-1);
  for (let s = 0; s < sectors; s++) {
    const m = members[s]!;
    if (m.length < 6) continue;
    const span = rootY - quantile(m.map((i) => positions[i * 3 + 1]!), 0.03);
    if (span < spec.minSpan) continue;
    chainOf[s] = rig.chains.length;
    rig.chains.push(chainOver(positions, m, rootY, span, 'ring', profile.rootFade));
  }
  for (const i of below) {
    const x = ringAzimuth(positions[i * 3]!, positions[i * 3 + 2]!, axis) / step;
    const a = Math.floor(x) % sectors;
    const b = (a + 1) % sectors;
    rig.links.set([chainOf[a]!, chainOf[b]!, x - Math.floor(x)], i * 3);
  }
}

/** Connected pieces (triangles whose vertices all pass `keep`), welding vertices at the same position. */
export function pieces(positions: ArrayLike<number>, index: ArrayLike<number> | null, keep: (i: number) => boolean): number[][] {
  const count = Math.floor(positions.length / 3);
  const parent = new Int32Array(count).map((_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[x] !== r) {
      const next = parent[x]!;
      parent[x] = r;
      x = next;
    }
    return r;
  };
  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const weld = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    if (!keep(i)) continue;
    const key = `${Math.round(positions[i * 3]! * 5000)},${Math.round(positions[i * 3 + 1]! * 5000)},${Math.round(positions[i * 3 + 2]! * 5000)}`;
    const first = weld.get(key);
    if (first === undefined) weld.set(key, i);
    else unite(i, first);
  }
  const tris = index ? index.length : count;
  for (let t = 0; t + 2 < tris; t += 3) {
    const a = index ? index[t]! : t;
    const b = index ? index[t + 1]! : t + 1;
    const c = index ? index[t + 2]! : t + 2;
    if (!keep(a) || !keep(b) || !keep(c)) continue;
    unite(a, b);
    unite(b, c);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    if (!keep(i)) continue;
    const r = find(i);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(i);
  }
  return [...groups.values()];
}

function buildDangles(input: ClothRigInput, spec: DangleSpec, taken: Uint8Array, rig: GarmentClothRig): void {
  const { positions, zone, profile } = input;
  const keep = (i: number): boolean => spec.zone === undefined || Math.round(zone?.[i] ?? 0) === spec.zone;
  for (const piece of pieces(positions, input.index, keep)) {
    if (rig.chains.length >= input.maxChains) return;
    if (piece.length < 6) continue;
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const i of piece) {
      const p = at(positions, i);
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k]!, p[k]!);
        hi[k] = Math.max(hi[k]!, p[k]!);
      }
    }
    const extent = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const span = hi[1] - lo[1];
    if (extent > spec.maxExtent || span < spec.minSpan) continue;
    if (spec.midline !== undefined && Math.abs((lo[0] + hi[0]) / 2) > spec.midline) continue;
    const c = rig.chains.length;
    rig.chains.push(chainOver(positions, piece, hi[1], span, 'dangle', profile.rootFade));
    for (const i of piece) {
      taken[i] = 1;
      rig.links.set([c, -1, 0], i * 3);
    }
  }
}

/** The chains of a garment and every vertex's link to them (dangles first: a tie below the ring root is a tie). */
export function buildClothRig(input: ClothRigInput): GarmentClothRig {
  const count = Math.floor(input.positions.length / 3);
  const rig: GarmentClothRig = { chains: [], links: new Float32Array(count * 3) };
  for (let i = 0; i < count; i++) rig.links.set([-1, -1, 0], i * 3);
  if (!(input.profile.gain > 0) || input.maxChains <= 0) return rig;
  const taken = new Uint8Array(count);
  const { ring, dangles } = input.profile;
  // Dangles reserve their chains after the ring's, but claim their vertices first.
  const dangleRig: GarmentClothRig = { chains: [], links: new Float32Array(count * 3).fill(-1) };
  const ringBudget = ring ? Math.min(ring.sectors, input.maxChains) : 0;
  if (dangles) buildDangles({ ...input, maxChains: input.maxChains - ringBudget }, dangles, taken, dangleRig);
  if (ring) buildRing({ ...input, maxChains: input.maxChains - dangleRig.chains.length }, ring, taken, rig);
  const offset = rig.chains.length;
  for (const chain of dangleRig.chains) rig.chains.push(chain);
  for (let i = 0; i < count; i++) {
    if (!taken[i]) continue;
    rig.links.set([dangleRig.links[i * 3]! + offset, -1, 0], i * 3);
  }
  return rig;
}

/** Global chain indices (−1 none, < 63) and B's weight in one float: (A + 1) + 64 (B + 1) + 0.9 wB. */
export function packChains(a: number, b: number, wB: number): number {
  const ia = a >= 0 ? Math.min(62, a) + 1 : 0;
  const ib = b >= 0 ? Math.min(62, b) + 1 : 0;
  return ia + 64 * ib + 0.9 * Math.min(1, Math.max(0, wB));
}

export function unpackChains(v: number): { a: number; b: number; wB: number } {
  const whole = Math.floor(v + 1e-6);
  return { a: (whole % 64) - 1, b: Math.floor(whole / 64) - 1, wB: Math.min(1, Math.max(0, (v - whole) / 0.9)) };
}

/** Shader u of a rest height on a chain (0 at the root, 1 at the hem). */
export const chainU = (chain: Pick<ClothChainRest, 'rootY' | 'span'>, y: number): number =>
  Math.min(1, Math.max(0, (chain.rootY - y) / Math.max(1e-4, chain.span)));

// Soft-tissue regions (FLESH1, SPEC §39.2): belly, glutes, chest, thighs, upper arms and cheeks, on both bodies. Each
// body vertex gets up to two region weights (attribute `ssSoft` = wA, iA, wB, iB), from its bone weights gated by
// smooth shapes placed on the rest joints (ellipsoids and limb segments). Garments and underlayer pieces copy the
// weights of the nearest body vertex, so tight clothes move and dent with the skin under them. Pure: no three.js.
// Computed at load time from the shipped bone weights and joints (instead of a Blender bake): cheap and deterministic.

export type Vec3 = [number, number, number];

export const SOFT_REGIONS = [
  'belly', 'glute_l', 'glute_r', 'chest_l', 'chest_r', 'thigh_l', 'thigh_r', 'upperarm_l', 'upperarm_r', 'cheeks',
] as const;
export type SoftRegion = (typeof SOFT_REGIONS)[number];
export const REGION_COUNT = SOFT_REGIONS.length;

/** Regional family: shares dynamics and body strength rules (secondaryMotion.ts). */
export type RegionFamily = 'belly' | 'glute' | 'chest' | 'thigh' | 'upperarm' | 'cheeks';

export const regionFamily = (region: SoftRegion): RegionFamily => region.replace(/_[lr]$/, '') as RegionFamily;

export interface RegionInputs {
  /** Rest positions (xyz per vertex, skin space: Y up, +Z front, +X the body's left). */
  positions: ArrayLike<number>;
  /** Four bone indices and weights per vertex. */
  skinIndex: ArrayLike<number>;
  skinWeight: ArrayLike<number>;
  boneNames: readonly string[];
  /** Rest joint heads (body meta `baseJoints`). */
  joints: Readonly<Record<string, Vec3>>;
  /** Bust landmark (body meta), one side; mirrored. */
  bust?: Vec3 | undefined;
}

/** Per region: the bone whose motion drives it and the rest point that follows that bone (secondary motion). */
export interface RegionAnchor {
  region: SoftRegion;
  bone: string;
  point: Vec3;
}

interface Shape {
  region: SoftRegion;
  bones: readonly string[];
  anchor: string;
  center: Vec3;
  weight: (p: Vec3) => number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const mirror = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];

/** 1 in the core, 0 outside the ellipsoid. */
function ellipsoid(p: Vec3, c: Vec3, r: Vec3): number {
  const q = ((p[0] - c[0]) / r[0]) ** 2 + ((p[1] - c[1]) / r[1]) ** 2 + ((p[2] - c[2]) / r[2]) ** 2;
  return 1 - smoothstep(0.3, 1, q);
}

/** 1 along the middle of a limb segment (t0…t1 of a→b) within `radius` of its axis. */
function segment(p: Vec3, a: Vec3, b: Vec3, t0: number, t1: number, radius: number): number {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
  const t = ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2;
  const along = smoothstep(t0, t0 + 0.12, t) * (1 - smoothstep(t1 - 0.12, t1, t));
  const q: Vec3 = [a[0] + ab[0] * t - p[0], a[1] + ab[1] * t - p[1], a[2] + ab[2] * t - p[2]];
  return along * (1 - smoothstep(radius * 0.6, radius, Math.hypot(q[0], q[1], q[2])));
}

/** Frontmost mid-line head vertex (the nose tip), or null. */
function noseTip(inputs: RegionInputs, headBone: number, head: Vec3): Vec3 | null {
  const { positions, skinIndex, skinWeight } = inputs;
  let best: Vec3 | null = null;
  const n = positions.length / 3;
  for (let v = 0; v < n; v++) {
    const x = positions[v * 3]!;
    const y = positions[v * 3 + 1]!;
    const z = positions[v * 3 + 2]!;
    if (Math.abs(x) > 0.006 || y < head[1]) continue;
    let w = 0;
    for (let k = 0; k < 4; k++) if (skinIndex[v * 4 + k] === headBone) w += skinWeight[v * 4 + k]!;
    if (w < 0.5) continue;
    if (!best || z > best[2]) best = [x, y, z];
  }
  return best;
}

function shapes(inputs: RegionInputs): Shape[] {
  const J = (name: string): Vec3 => inputs.joints[name] ?? [0, 0, 0];
  const out: Shape[] = [];
  const spine1 = J('spine_01');
  const bellyC = add(mid(spine1, J('spine_02')), [0, 0, 0.07]);
  out.push({
    region: 'belly', bones: ['pelvis', 'spine_01', 'spine_02'], anchor: 'spine_01', center: bellyC,
    weight: (p) => ellipsoid(p, bellyC, [0.15, 0.13, 0.13]) * smoothstep(-0.01, 0.05, p[2] - spine1[2]),
  });
  const pelvis = J('pelvis');
  for (const side of ['l', 'r'] as const) {
    const thigh = J(`thigh_${side}`);
    const gluteC: Vec3 = [thigh[0] * 0.85, thigh[1] - 0.06, pelvis[2] - 0.09];
    out.push({
      region: `glute_${side}`, bones: ['pelvis', `thigh_${side}`], anchor: 'pelvis', center: gluteC,
      weight: (p) => ellipsoid(p, gluteC, [0.1, 0.12, 0.11]) * smoothstep(0, 0.04, pelvis[2] - p[2]),
    });
  }
  const chest = J('spine_03');
  for (const side of ['l', 'r'] as const) {
    const sign = side === 'l' ? 1 : -1;
    const bust = inputs.bust;
    const c: Vec3 = bust ? [Math.abs(bust[0]) * sign, bust[1], bust[2] - 0.045] : add(chest, [0.09 * sign, 0.12, 0.12]);
    out.push({
      region: `chest_${side}`, bones: ['spine_02', 'spine_03', `clavicle_${side}`], anchor: 'spine_03', center: c,
      weight: (p) => ellipsoid(p, c, [0.085, 0.085, 0.075]) * smoothstep(0, 0.05, p[2] - chest[2]),
    });
  }
  for (const side of ['l', 'r'] as const) {
    const a = J(`thigh_${side}`);
    const b = J(`calf_${side}`);
    out.push({
      region: `thigh_${side}`, bones: [`thigh_${side}`], anchor: `thigh_${side}`, center: add(a, [(b[0] - a[0]) * 0.45, (b[1] - a[1]) * 0.45, (b[2] - a[2]) * 0.45]),
      weight: (p) => segment(p, a, b, 0.08, 0.85, 0.14),
    });
    const ua = J(`upperarm_${side}`);
    const ub = J(`lowerarm_${side}`);
    out.push({
      region: `upperarm_${side}`, bones: [`upperarm_${side}`], anchor: `upperarm_${side}`, center: mid(ua, ub),
      weight: (p) => segment(p, ua, ub, 0.12, 0.88, 0.09),
    });
  }
  const head = J('head');
  const headBone = inputs.boneNames.indexOf('head');
  const nose = headBone >= 0 ? noseTip(inputs, headBone, head) : null;
  if (nose) {
    const left = add(nose, [0.042, -0.012, -0.035]);
    const right = mirror(left);
    out.push({
      region: 'cheeks', bones: ['head'], anchor: 'head', center: mid(left, right),
      weight: (p) => Math.max(ellipsoid(p, left, [0.028, 0.026, 0.03]), ellipsoid(p, right, [0.028, 0.026, 0.03])),
    });
  }
  return out;
}

/** The anchor bone and rest point of every region present on this body (in SOFT_REGIONS order). */
export function regionAnchors(inputs: Pick<RegionInputs, 'joints' | 'bust'> & Partial<RegionInputs>): RegionAnchor[] {
  const full: RegionInputs = { positions: [], skinIndex: [], skinWeight: [], boneNames: [], ...inputs };
  const byRegion = new Map(shapes(full).map((s) => [s.region, s]));
  const J = (name: string): Vec3 => inputs.joints[name] ?? [0, 0, 0];
  return SOFT_REGIONS.map((region) => {
    const s = byRegion.get(region);
    // Cheeks need the mesh (nose tip); without it they follow the head joint.
    return s ? { region, bone: s.anchor, point: s.center } : { region, bone: 'head', point: add(J('head'), [0, 0.03, 0.08]) };
  });
}

/** Region weights per vertex: Float32Array of (wA, iA, wB, iB), the two strongest regions (weights sum ≤ 1). */
export function computeRegionWeights(inputs: RegionInputs): Float32Array {
  const list = shapes(inputs);
  const boneOf = new Map(inputs.boneNames.map((name, i) => [i, name]));
  const n = inputs.positions.length / 3;
  const out = new Float32Array(n * 4);
  const p: Vec3 = [0, 0, 0];
  for (let v = 0; v < n; v++) {
    p[0] = inputs.positions[v * 3]!;
    p[1] = inputs.positions[v * 3 + 1]!;
    p[2] = inputs.positions[v * 3 + 2]!;
    let bestW = 0;
    let bestI = 0;
    let nextW = 0;
    let nextI = 0;
    for (const shape of list) {
      let bw = 0;
      for (let k = 0; k < 4; k++) {
        const name = boneOf.get(inputs.skinIndex[v * 4 + k]!);
        if (name && shape.bones.includes(name)) bw += inputs.skinWeight[v * 4 + k]!;
      }
      if (bw < 0.15) continue;
      const w = smoothstep(0.15, 0.5, bw) * shape.weight(p);
      if (w <= 1e-3) continue;
      const index = SOFT_REGIONS.indexOf(shape.region);
      if (w > bestW) {
        nextW = bestW;
        nextI = bestI;
        bestW = w;
        bestI = index;
      } else if (w > nextW) {
        nextW = w;
        nextI = index;
      }
    }
    const sum = bestW + nextW;
    const scale = sum > 1 ? 1 / sum : 1;
    out[v * 4] = bestW * scale;
    out[v * 4 + 1] = bestI;
    out[v * 4 + 2] = nextW * scale;
    out[v * 4 + 3] = nextI;
  }
  return out;
}

/** Total soft weight of a vertex (0 = bony or not soft, 1 = fully soft). */
export const softAmount = (weights: ArrayLike<number>, v: number): number => Math.min(1, weights[v * 4]! + weights[v * 4 + 2]!);

const CELL = 0.03;

/**
 * Weights for another mesh (a garment) from the nearest body vertex (rest positions in the same space). Vertices with
 * no body vertex within `maxDistance` get none.
 */
export function transferRegionWeights(bodyPositions: ArrayLike<number>, bodyWeights: Float32Array, positions: ArrayLike<number>, maxDistance = 0.12): Float32Array {
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  const nb = bodyPositions.length / 3;
  for (let v = 0; v < nb; v++) {
    const k = key(Math.floor(bodyPositions[v * 3]! / CELL), Math.floor(bodyPositions[v * 3 + 1]! / CELL), Math.floor(bodyPositions[v * 3 + 2]! / CELL));
    const list = grid.get(k);
    if (list) list.push(v);
    else grid.set(k, [v]);
  }
  const n = positions.length / 3;
  const out = new Float32Array(n * 4);
  const rings = Math.ceil(maxDistance / CELL);
  for (let v = 0; v < n; v++) {
    const x = positions[v * 3]!;
    const y = positions[v * 3 + 1]!;
    const z = positions[v * 3 + 2]!;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    const cz = Math.floor(z / CELL);
    let best = -1;
    let bestD = maxDistance * maxDistance;
    for (let r = 0; r <= rings && best < 0; r++) {
      // Search shell r; one more shell after the first hit could be closer, but cells are small enough to ignore it.
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== r) continue;
        for (const b of grid.get(key(cx + i, cy + j, cz + k)) ?? []) {
          const d = (bodyPositions[b * 3]! - x) ** 2 + (bodyPositions[b * 3 + 1]! - y) ** 2 + (bodyPositions[b * 3 + 2]! - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = b;
          }
        }
      }
    }
    if (best >= 0) out.set(bodyWeights.subarray(best * 4, best * 4 + 4), v * 4);
  }
  return out;
}

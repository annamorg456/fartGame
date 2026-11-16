// Living-body regions (FLESH2, SPEC §39.4): the muscle bellies that bulge when they flex (biceps, triceps, forearms,
// thighs, calves, glutes, pecs, abs) and the two breathing areas (rib cage, belly). Each region is a self-made smooth
// bump on the rest mesh (ellipsoids and limb segments on the rest joints, gated by the region's bones like FLESH1's
// soft regions); at runtime a region moves its vertices along the rest normal by its weight × the frame's amount, before
// skinning. Per vertex the two strongest regions are kept (attribute `ssLiving` = wA, iA, wB, iB; not normalized:
// every region is its own bump). Garments copy the nearest body vertex (nearestIndices). Pure: no three.js.

export type Vec3 = [number, number, number];

export const LIVING_REGIONS = [
  'biceps_l', 'biceps_r', 'triceps_l', 'triceps_r', 'forearm_l', 'forearm_r', 'quad_l', 'quad_r', 'calf_l', 'calf_r',
  'glute_l', 'glute_r', 'pec_l', 'pec_r', 'abs', 'breath_chest', 'breath_belly',
] as const;
export type LivingRegion = (typeof LIVING_REGIONS)[number];
export const LIVING_COUNT = LIVING_REGIONS.length;
export const livingIndex = (r: LivingRegion): number => LIVING_REGIONS.indexOf(r);

export interface LivingInputs {
  /** Rest positions (xyz per vertex, skin space: Y up, +Z front, +X the body's left). */
  positions: ArrayLike<number>;
  skinIndex: ArrayLike<number>;
  skinWeight: ArrayLike<number>;
  boneNames: readonly string[];
  joints: Readonly<Record<string, Vec3>>;
}

interface Shape {
  region: LivingRegion;
  bones: readonly string[];
  weight: (p: Vec3) => number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function ellipsoid(p: Vec3, c: Vec3, r: Vec3): number {
  const q = ((p[0] - c[0]) / r[0]) ** 2 + ((p[1] - c[1]) / r[1]) ** 2 + ((p[2] - c[2]) / r[2]) ** 2;
  return 1 - smoothstep(0.15, 1, q);
}

/** Bump along a limb segment a→b (between t0 and t1, highest in the middle) within `radius` of the axis. */
function limb(p: Vec3, a: Vec3, b: Vec3, t0: number, t1: number, radius: number): { w: number; axis: Vec3 } {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
  const t = ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2;
  const mid = (t0 + t1) / 2;
  const half = (t1 - t0) / 2;
  const along = 1 - smoothstep(0.35, 1, Math.abs(t - mid) / half);
  const axis: Vec3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  const d = Math.hypot(axis[0] - p[0], axis[1] - p[1], axis[2] - p[2]);
  return { w: along * (1 - smoothstep(radius * 0.7, radius, d)), axis };
}

function shapes(inputs: LivingInputs): Shape[] {
  const J = (name: string): Vec3 => inputs.joints[name] ?? [0, 0, 0];
  const out: Shape[] = [];
  for (const side of ['l', 'r'] as const) {
    const sign = side === 'l' ? 1 : -1;
    const ua = J(`upperarm_${side}`);
    const ub = J(`lowerarm_${side}`);
    const hand = J(`hand_${side}`);
    out.push({
      region: `biceps_${side}`, bones: [`upperarm_${side}`],
      weight: (p) => {
        const s = limb(p, ua, ub, 0.25, 0.9, 0.065);
        return s.w * smoothstep(-0.004, 0.02, p[2] - s.axis[2]);
      },
    });
    out.push({
      region: `triceps_${side}`, bones: [`upperarm_${side}`],
      weight: (p) => {
        const s = limb(p, ua, ub, 0.15, 0.8, 0.065);
        return s.w * smoothstep(-0.004, 0.02, s.axis[2] - p[2]);
      },
    });
    out.push({ region: `forearm_${side}`, bones: [`lowerarm_${side}`], weight: (p) => limb(p, ub, hand, 0.0, 0.55, 0.055).w });
    const ta = J(`thigh_${side}`);
    const tb = J(`calf_${side}`);
    const foot = J(`foot_${side}`);
    out.push({
      region: `quad_${side}`, bones: [`thigh_${side}`],
      weight: (p) => {
        const s = limb(p, ta, tb, 0.15, 0.9, 0.11);
        return s.w * smoothstep(-0.02, 0.03, p[2] - s.axis[2]);
      },
    });
    out.push({
      region: `calf_${side}`, bones: [`calf_${side}`],
      weight: (p) => {
        const s = limb(p, tb, foot, 0.08, 0.55, 0.08);
        return s.w * smoothstep(-0.01, 0.025, s.axis[2] - p[2]);
      },
    });
    const pelvis = J('pelvis');
    const gluteC: Vec3 = [ta[0] * 0.85, ta[1] - 0.05, pelvis[2] - 0.09];
    out.push({
      region: `glute_${side}`, bones: ['pelvis', `thigh_${side}`],
      weight: (p) => ellipsoid(p, gluteC, [0.09, 0.11, 0.1]) * smoothstep(0, 0.04, pelvis[2] - p[2]),
    });
    const chest = J('spine_03');
    const clav = J(`clavicle_${side}`);
    const pecC: Vec3 = [0.085 * sign, (chest[1] + clav[1]) / 2 + 0.01, chest[2] + 0.1];
    out.push({
      region: `pec_${side}`, bones: ['spine_03', `clavicle_${side}`, 'spine_02'],
      weight: (p) => ellipsoid(p, pecC, [0.08, 0.065, 0.07]) * smoothstep(0, 0.05, p[2] - chest[2]),
    });
  }
  const s1 = J('spine_01');
  const s2 = J('spine_02');
  const s3 = J('spine_03');
  const absC: Vec3 = [0, (s1[1] + s3[1]) / 2, s2[2] + 0.1];
  out.push({
    region: 'abs', bones: ['pelvis', 'spine_01', 'spine_02', 'spine_03'],
    weight: (p) => ellipsoid(p, absC, [0.075, 0.12, 0.1]) * smoothstep(0, 0.05, p[2] - s2[2]),
  });
  const ribC: Vec3 = [0, s3[1] + 0.05, s3[2] + 0.02];
  out.push({
    region: 'breath_chest', bones: ['spine_02', 'spine_03', 'clavicle_l', 'clavicle_r'],
    // Front and sides expand most, the back a little.
    weight: (p) => ellipsoid(p, ribC, [0.17, 0.15, 0.16]) * (0.3 + 0.7 * smoothstep(-0.06, 0.04, p[2] - s3[2])),
  });
  const bellyC: Vec3 = [0, s1[1] + 0.01, s1[2] + 0.08];
  out.push({
    region: 'breath_belly', bones: ['pelvis', 'spine_01', 'spine_02'],
    weight: (p) => ellipsoid(p, bellyC, [0.14, 0.12, 0.13]) * smoothstep(-0.01, 0.05, p[2] - s1[2]),
  });
  return out;
}

/** Per vertex (wA, iA, wB, iB): the two strongest living regions. */
export function computeLivingWeights(inputs: LivingInputs): Float32Array {
  const list = shapes(inputs);
  const n = inputs.positions.length / 3;
  const out = new Float32Array(n * 4);
  const p: Vec3 = [0, 0, 0];
  const bones = list.map((s) => new Set(s.bones.map((b) => inputs.boneNames.indexOf(b)).filter((i) => i >= 0)));
  for (let v = 0; v < n; v++) {
    p[0] = inputs.positions[v * 3]!;
    p[1] = inputs.positions[v * 3 + 1]!;
    p[2] = inputs.positions[v * 3 + 2]!;
    let bestW = 0;
    let bestI = 0;
    let nextW = 0;
    let nextI = 0;
    list.forEach((shape, s) => {
      let bw = 0;
      for (let k = 0; k < 4; k++) if (bones[s]!.has(inputs.skinIndex[v * 4 + k]!)) bw += inputs.skinWeight[v * 4 + k]!;
      if (bw < 0.15) return;
      const w = smoothstep(0.15, 0.55, bw) * shape.weight(p);
      if (w <= 2e-3) return;
      const index = livingIndex(shape.region);
      if (w > bestW) {
        nextW = bestW;
        nextI = bestI;
        bestW = w;
        bestI = index;
      } else if (w > nextW) {
        nextW = w;
        nextI = index;
      }
    });
    out[v * 4] = bestW;
    out[v * 4 + 1] = bestI;
    out[v * 4 + 2] = nextW;
    out[v * 4 + 3] = nextI;
  }
  return out;
}

const CELL = 0.03;

/**
 * For every point of `positions`, the nearest point of `reference` within `maxDistance` (−1 when none) and its
 * distance. Both in the same rest space (garments over the body).
 */
export function nearestIndices(reference: ArrayLike<number>, positions: ArrayLike<number>, maxDistance = 0.12): { index: Int32Array; distance: Float32Array } {
  const grid = new Map<number, number[]>();
  const key = (x: number, y: number, z: number): number => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  const nb = reference.length / 3;
  for (let v = 0; v < nb; v++) {
    const k = key(Math.floor(reference[v * 3]! / CELL), Math.floor(reference[v * 3 + 1]! / CELL), Math.floor(reference[v * 3 + 2]! / CELL));
    const list = grid.get(k);
    if (list) list.push(v);
    else grid.set(k, [v]);
  }
  const n = positions.length / 3;
  const index = new Int32Array(n).fill(-1);
  const distance = new Float32Array(n).fill(Infinity);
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
    // One extra shell after the first hit: a point in the next shell can still be closer.
    let stop = rings;
    for (let r = 0; r <= stop; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== r) continue;
        for (const b of grid.get(key(cx + i, cy + j, cz + k)) ?? []) {
          const d = (reference[b * 3]! - x) ** 2 + (reference[b * 3 + 1]! - y) ** 2 + (reference[b * 3 + 2]! - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = b;
          }
        }
      }
      if (best >= 0 && stop === rings) stop = Math.min(rings, r + 1);
    }
    index[v] = best;
    if (best >= 0) distance[v] = Math.sqrt(bestD);
  }
  return { index, distance };
}

/** Copies `itemSize` values per point from the reference arrays through a nearestIndices map (0 where none). */
export function transferByIndex(values: ArrayLike<number>, itemSize: number, map: Int32Array): Float32Array {
  const out = new Float32Array(map.length * itemSize);
  for (let v = 0; v < map.length; v++) {
    const b = map[v]!;
    if (b < 0) continue;
    for (let c = 0; c < itemSize; c++) out[v * itemSize + c] = values[b * itemSize + c]!;
  }
  return out;
}

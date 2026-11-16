// Pose-space correctives (FLESH2, SPEC §39.4). The pipeline (blender/body_correctives.py) poses the body at sampled
// joint rotations and stores, per sample, the difference between plain skinning and a volume-preserving Corrective
// Smooth result as a rest-space shape (characters/<sex>/correctives.json + .bin). At runtime each joint group turns
// its current rotation (the bone relative to its parent, both relative to rest: a rotation vector in the rest frame,
// the same quantity the bake recorded per sample) into shape weights by radial basis interpolation: Gaussian kernels
// on the samples plus the rest pose (weight 0), solved so every sample gets exactly its own shape. Pure function of
// the pose, so scrubbing and rendering match. Pure: no three.js.
import { quatFromMatrix, type Quat } from './dqs.ts';

export type Vec3 = [number, number, number];

export interface CorrectiveSample {
  id: string;
  /** Rotation vector (axis × angle, rad) of the bone relative to its parent in the rest frame at this sample. */
  rotvec: Vec3;
  /** Shape (morph target) name. */
  target: string;
}

export interface CorrectiveGroup {
  id: string;
  /** The bone whose rotation drives the group (the last bone of a chain) and its reference (the chain's parent). */
  bone: string;
  parent: string;
  /** Kernel width (rad); default: 0.75 × the mean distance from each sample to its nearest neighbour or the rest. */
  sigma?: number;
  samples: CorrectiveSample[];
}

/** characters/<sex>/correctives.json (the .bin holds the vertex positions and deltas). */
export interface CorrectiveFile {
  version: 1;
  groups: CorrectiveGroup[];
  /** Rest positions of every vertex touched by any shape: `vertexCount` × 3 float32 at the start of the .bin. */
  vertexCount: number;
  /** Per shape: `count` entries at `offset` (entry index); entries are uint32 vertex + int16 × 3 delta (× quant m). */
  targets: Array<{ name: string; offset: number; count: number }>;
  entries: number;
  quant: number;
}

export interface DecodedShape {
  name: string;
  /** Unique-vertex indices and rest-space deltas (m, 3 per entry). */
  vertices: Uint32Array;
  deltas: Float32Array;
}

/** Decodes the .bin: positions (float32 × 3 × vertexCount), vertex indices (uint32 × entries), deltas (int16 × 3). */
export function decodeCorrectives(file: CorrectiveFile, bin: ArrayBuffer): { positions: Float32Array; shapes: DecodedShape[] } {
  const posBytes = file.vertexCount * 12;
  const idxBytes = file.entries * 4;
  if (bin.byteLength < posBytes + idxBytes + file.entries * 6) throw new Error('Corrective data is truncated');
  const positions = new Float32Array(bin, 0, file.vertexCount * 3);
  const indices = new Uint32Array(bin, posBytes, file.entries);
  const deltas = new Int16Array(bin, posBytes + idxBytes, file.entries * 3);
  const shapes = file.targets.map((t) => {
    const d = new Float32Array(t.count * 3);
    for (let i = 0; i < t.count * 3; i++) d[i] = deltas[t.offset * 3 + i]! * file.quant;
    return { name: t.name, vertices: indices.slice(t.offset, t.offset + t.count), deltas: d };
  });
  return { positions, shapes };
}

/**
 * Indices of `positions` (xyz) at each reference point (within `tolerance` m): the corrective file stores rest
 * positions, the runtime geometry is split along mask cells (seams duplicate vertices), so one point can map to several.
 */
export function matchPositions(reference: ArrayLike<number>, positions: ArrayLike<number>, tolerance = 2e-4): number[][] {
  const cell = tolerance * 2;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  const n = positions.length / 3;
  for (let v = 0; v < n; v++) {
    const k = key(Math.floor(positions[v * 3]! / cell), Math.floor(positions[v * 3 + 1]! / cell), Math.floor(positions[v * 3 + 2]! / cell));
    const list = grid.get(k);
    if (list) list.push(v);
    else grid.set(k, [v]);
  }
  const out: number[][] = [];
  const t2 = tolerance * tolerance;
  for (let r = 0; r < reference.length / 3; r++) {
    const x = reference[r * 3]!;
    const y = reference[r * 3 + 1]!;
    const z = reference[r * 3 + 2]!;
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const cz = Math.floor(z / cell);
    const hits: number[] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      for (const v of grid.get(key(cx + i, cy + j, cz + k)) ?? []) {
        if ((positions[v * 3]! - x) ** 2 + (positions[v * 3 + 1]! - y) ** 2 + (positions[v * 3 + 2]! - z) ** 2 <= t2) hits.push(v);
      }
    }
    out.push(hits);
  }
  return out;
}

/** Rotation vector (axis × angle) of a unit quaternion, shortest way (angle ≤ π). */
export function rotvecOfQuat(q: Quat): Vec3 {
  let [x, y, z, w] = q;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) return [2 * x, 2 * y, 2 * z];
  const angle = 2 * Math.atan2(s, w);
  return [(x / s) * angle, (y / s) * angle, (z / s) * angle];
}

/** Rotation vector of a column-major rotation matrix (3×3 or 4×4 layout). */
export const rotvecOfMatrix = (e: ArrayLike<number>, stride: 3 | 4 = 4): Vec3 => rotvecOfQuat(quatFromMatrix(e, stride));

/** Solves A x = b in place (Gaussian elimination with partial pivoting; A is n × n row-major). */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    const pivot = m[c]![c]! || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = m[r]![c]! / pivot;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= m[r]![k]! * x[k]!;
    x[r] = s / (m[r]![r]! || 1e-12);
  }
  return x;
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Radial basis interpolation over the samples of one group (plus the rest pose at the origin, weight 0). weights(x)
 * gives one weight per sample, exactly 1 at its own sample and 0 at the rest pose and at the other samples, smooth in
 * between, clamped to 0–1. Inputs beyond the farthest sample are pulled back to its distance (no runaway at the end of
 * a bend: a fully bent elbow keeps the full shape).
 */
export class Rbf {
  readonly sigma: number;
  private readonly nodes: Vec3[];
  private readonly coeffs: number[][];
  private readonly reach: number;

  constructor(samples: readonly Vec3[], sigma?: number) {
    this.nodes = [[0, 0, 0], ...samples.map((s): Vec3 => [s[0], s[1], s[2]])];
    const near = samples.map((s, i) => Math.min(...this.nodes.filter((_, j) => j !== i + 1).map((o) => dist(s, o))));
    const mean = near.length ? near.reduce((a, b) => a + b, 0) / near.length : 1;
    this.sigma = sigma ?? Math.max(0.05, 0.75 * mean);
    this.reach = Math.max(0, ...samples.map((s) => Math.hypot(s[0], s[1], s[2])));
    const n = this.nodes.length;
    const phi = this.nodes.map((a) => this.nodes.map((b) => this.kernel(dist(a, b))));
    for (let i = 0; i < n; i++) phi[i]![i]! += 1e-6;
    this.coeffs = samples.map((_, k) => solve(phi.map((r) => [...r]), this.nodes.map((__, j) => (j === k + 1 ? 1 : 0))));
  }

  private kernel(r: number): number {
    const q = r / this.sigma;
    return Math.exp(-q * q);
  }

  /** One weight per sample (0–1) for the input rotation vector. */
  weights(x: Vec3, out: Float32Array<ArrayBufferLike> = new Float32Array(this.coeffs.length)): Float32Array<ArrayBufferLike> {
    const len = Math.hypot(x[0], x[1], x[2]);
    const s = this.reach > 0 && len > this.reach ? this.reach / len : 1;
    const p: Vec3 = [x[0] * s, x[1] * s, x[2] * s];
    const k = this.nodes.map((node) => this.kernel(dist(p, node)));
    for (let i = 0; i < this.coeffs.length; i++) {
      const c = this.coeffs[i]!;
      let w = 0;
      for (let j = 0; j < k.length; j++) w += c[j]! * k[j]!;
      out[i] = Math.min(1, Math.max(0, w));
    }
    return out;
  }
}

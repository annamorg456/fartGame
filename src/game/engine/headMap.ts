// A head's outline for soft contact (engine/press.ts): a radius per direction round the middle of the skull, measured on the
// baked head and the hair close to it, as a small texture the flesh shader reads. Pure geometry.
import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping, Vector3 } from 'three';

/** The head's outline: columns round it, rows from its crown to its neck. */
export const HEAD_COLS = 128;
export const HEAD_ROWS = 64;

export interface HeadMap {
  /** The middle it is measured from (head space: the character's bind pose, y up, z forward). */
  centre: Vector3;
  /** HEAD_ROWS x HEAD_COLS radii (m). */
  radii: Float32Array;
  texture: DataTexture;
}

/** Column and row (continuous) of a direction: 0 is the face (+z), going to its left; row 0 the crown. */
export function headCell(x: number, y: number, z: number): [number, number] {
  const l = Math.hypot(x, y, z) || 1;
  const u = Math.atan2(x, z) / (2 * Math.PI);
  const v = Math.acos(Math.max(-1, Math.min(1, y / l))) / Math.PI;
  return [(u - Math.floor(u)) * HEAD_COLS, v * HEAD_ROWS];
}

/** The radius in a direction (bilinear; what the shader reads). */
export function headRadius(radii: Float32Array, x: number, y: number, z: number): number {
  const [c, r] = headCell(x, y, z);
  const cx = c - 0.5;
  const ry = Math.max(0, Math.min(HEAD_ROWS - 1, r - 0.5));
  const c0 = Math.floor(cx);
  const r0 = Math.floor(ry);
  const fx = cx - c0;
  const fy = ry - r0;
  const at = (cc: number, rr: number): number => radii[Math.min(HEAD_ROWS - 1, rr) * HEAD_COLS + (((cc % HEAD_COLS) + HEAD_COLS) % HEAD_COLS)]!;
  return (at(c0, r0) * (1 - fx) + at(c0 + 1, r0) * fx) * (1 - fy) + (at(c0, r0 + 1) * (1 - fx) + at(c0 + 1, r0 + 1) * fx) * fy;
}

/**
 * The radii from a head's triangles (head space points, three per triangle) and the hair's points (kept within `hair` of
 * the skin under them): the outermost in each direction, small gaps filled from their neighbours.
 */
export function headRadii(tris: Float32Array, hairPoints: Float32Array, centre: Vector3, hair = 0.016): Float32Array {
  const radii = new Float32Array(HEAD_COLS * HEAD_ROWS);
  const put = (x: number, y: number, z: number, cap = Infinity): void => {
    const r = Math.hypot(x, y, z);
    if (r < 0.02 || r > 0.22) return;
    const [c, w] = headCell(x, y, z);
    const i = Math.min(HEAD_ROWS - 1, Math.floor(w)) * HEAD_COLS + (Math.floor(c) % HEAD_COLS);
    const v = Math.min(r, cap);
    if (v > radii[i]!) radii[i] = v;
  };
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let i = 0; i + 8 < tris.length; i += 9) {
    a.set(tris[i]!, tris[i + 1]!, tris[i + 2]!).sub(centre);
    b.set(tris[i + 3]!, tris[i + 4]!, tris[i + 5]!).sub(centre);
    c.set(tris[i + 6]!, tris[i + 7]!, tris[i + 8]!).sub(centre);
    const n = Math.max(1, Math.min(12, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 0.003)));
    for (let s = 0; s <= n; s++) for (let t = 0; t <= n - s; t++) {
      const u = s / n;
      const v = t / n;
      const w = 1 - u - v;
      put(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
    }
  }
  fill(radii);
  const skin = radii.slice();
  for (let i = 0; i + 2 < hairPoints.length; i += 3) {
    const x = hairPoints[i]! - centre.x;
    const y = hairPoints[i + 1]! - centre.y;
    const z = hairPoints[i + 2]! - centre.z;
    put(x, y, z, headRadius(skin, x, y, z) + hair);
  }
  return radii;
}

function fill(radii: Float32Array): void {
  for (let pass = 0; pass < HEAD_ROWS; pass++) {
    let empty = 0;
    const next = radii.slice();
    for (let r = 0; r < HEAD_ROWS; r++) for (let c = 0; c < HEAD_COLS; c++) {
      const i = r * HEAD_COLS + c;
      if (radii[i]! > 0) continue;
      let sum = 0;
      let n = 0;
      for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
        const rr = r + dr;
        if (rr < 0 || rr >= HEAD_ROWS) continue;
        const v = radii[rr * HEAD_COLS + ((c + dc + HEAD_COLS) % HEAD_COLS)]!;
        if (v > 0) {
          sum += v;
          n++;
        }
      }
      if (n) next[i] = sum / n;
      else empty++;
    }
    radii.set(next);
    if (!empty) return;
  }
}

export function headTexture(radii: Float32Array): DataTexture {
  const data = new Uint16Array(radii.length);
  for (let i = 0; i < radii.length; i++) data[i] = DataUtils.toHalfFloat(radii[i]!);
  const t = new DataTexture(data, HEAD_COLS, HEAD_ROWS, RedFormat, HalfFloatType);
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.wrapS = RepeatWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

let noHead: DataTexture | null = null;
export const emptyHead = (): DataTexture => (noHead ??= headTexture(new Float32Array(HEAD_COLS * HEAD_ROWS)));

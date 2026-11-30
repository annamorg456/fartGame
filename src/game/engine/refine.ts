// A baked piece's surface cut finer, so it can give way under a body (engine/press.ts): every edge longer than `maxEdge`
// is halved, again and again, the same way from both its triangles (the cut depends on the edge alone: no cracks). The
// baked light's coordinates and the normals are carried along. Pure.
import { BufferAttribute, BufferGeometry, type Matrix4, Vector3 } from 'three';

/** Rounds of halving at most (an edge of 2 m down to 3 cm takes 6). */
const ROUNDS = 7;
/** A piece never grows past this many triangles. */
const MOST = 60_000;

export function refine(src: BufferGeometry, matrix: Matrix4, maxEdge = 0.055): BufferGeometry {
  const names = Object.keys(src.attributes);
  const sizes = names.map((n) => src.getAttribute(n).itemSize);
  const width = sizes.reduce((a, b) => a + b, 0);
  const pos = src.getAttribute('position');
  const at = names.indexOf('position') < 0 ? 0 : sizes.slice(0, names.indexOf('position')).reduce((a, b) => a + b, 0);
  const verts: number[] = [];
  for (let i = 0; i < pos.count; i++) for (const n of names) {
    const a = src.getAttribute(n);
    for (let k = 0; k < a.itemSize; k++) verts.push(a.getComponent(i, k));
  }
  const ix = src.getIndex();
  let tris: number[] = ix ? Array.from(ix.array) : Array.from({ length: pos.count }, (_, i) => i);
  const world = (i: number, out: Vector3): Vector3 => out.set(verts[i * width + at]!, verts[i * width + at + 1]!, verts[i * width + at + 2]!).applyMatrix4(matrix);
  const a = new Vector3();
  const b = new Vector3();
  const limit = maxEdge * maxEdge;
  for (let round = 0; round < ROUNDS; round++) {
    const mids = new Map<number, number>();
    const count = verts.length / width;
    const mid = (i: number, j: number): number => {
      if (world(i, a).distanceToSquared(world(j, b)) <= limit) return -1;
      const key = i < j ? i * 4_194_304 + j : j * 4_194_304 + i;
      const had = mids.get(key);
      if (had !== undefined) return had;
      const m = verts.length / width;
      for (let k = 0; k < width; k++) verts.push((verts[i * width + k]! + verts[j * width + k]!) / 2);
      mids.set(key, m);
      return m;
    };
    const next: number[] = [];
    for (let t = 0; t < tris.length; t += 3) {
      const [i, j, k] = [tris[t]!, tris[t + 1]!, tris[t + 2]!];
      const ij = mid(i, j);
      const jk = mid(j, k);
      const ki = mid(k, i);
      const cut = (ij >= 0 ? 1 : 0) + (jk >= 0 ? 1 : 0) + (ki >= 0 ? 1 : 0);
      if (cut === 0) next.push(i, j, k);
      else if (cut === 3) next.push(i, ij, ki, ij, j, jk, ki, jk, k, ij, jk, ki);
      else if (cut === 1) {
        if (ij >= 0) next.push(i, ij, k, ij, j, k);
        else if (jk >= 0) next.push(i, j, jk, i, jk, k);
        else next.push(i, j, ki, ki, j, k);
      } else if (ij < 0) next.push(i, j, jk, i, jk, ki, ki, jk, k);
      else if (jk < 0) next.push(i, ij, ki, ij, j, k, ij, k, ki);
      else next.push(i, ij, k, ij, j, jk, ij, jk, k);
    }
    tris = next;
    if (verts.length / width === count || tris.length / 3 > MOST) break;
  }
  const out = new BufferGeometry();
  const n = verts.length / width;
  let off = 0;
  names.forEach((name, k) => {
    const size = sizes[k]!;
    const data = new Float32Array(n * size);
    for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) data[i * size + c] = verts[i * width + off + c]!;
    out.setAttribute(name, new BufferAttribute(data, size));
    off += size;
  });
  out.setIndex(tris);
  out.userData = { ...src.userData };
  return out;
}

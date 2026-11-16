// Hair chain collisions (HAIR1, SPEC §42): chain nodes are projected out of the character's own head, neck, chest,
// back and shoulders (CLIP1/§28.3 proxies) and out of CLIP2's contact primitives (pillows, seat backs, mattresses, other
// characters' bodies and hands), then the segment lengths are restored from the root down. Hair modelled close to the
// body (long hair lying on the back) sits inside the shrunk-free proxies at rest; an own-body obstacle therefore never
// pushes a node further out than the rigid (as modelled) hair already is, so the rest look never changes. External
// surfaces always keep the margin; planes fade out far behind them (another part of the scene), like CLIP2.
// Follow-up #62: an own torso capsule with a `reach` (bodySupport.ts, while the torso leans forward) also holds a node
// as far out as the rigid hair is, up to that reach, instead of only up to the node margin. Follow-up #65: another
// body's sphere or capsule never pushes a node deeper than the rigid hair is inside it either: where the modelled hair
// itself is inside it, the bodies' coarse proxies overlap at the head (a woman's glute sphere round a man's crown under
// her), and pushing the nodes out along her normal sank his short hair into his skull ("half bald"). Pure.
import { add, dot, length, scale, smoothstep, sub, type Vec3 } from './vec.ts';

export type HairObstacle =
  /**
   * `sink` (own body parts, follow-up #47): the deepest a node may stay inside, however deep the rigid hair goes (a
   * head tilted back or bent forward carries long hair into the back or chest); absent = as deep as the rigid hair.
   * `reach` with `hold` (own torso, follow-up #62, bodySupport.ts): while the torso leans forward under the hair
   * (`hold` 0-1), the node stays as far out as the skinned hair is, up to `reach` (m), instead of up to the node
   * margin: the proxies are slimmer than the body, so hair that gravity pulls onto the back rests where the modelled
   * hair lies, not a margin above the proxy (inside the skin). `loose`: only that hold (no margin, no sink).
   */
  | { kind: 'capsule'; a: Vec3; b: Vec3; radius: number; own: boolean; sink?: number; reach?: number; hold?: number; loose?: boolean }
  | { kind: 'sphere'; center: Vec3; radius: number; own: boolean }
  | { kind: 'plane'; point: Vec3; normal: Vec3; extent: number };

/** Nodes stay this far outside a surface (m): the strand's own thickness around its centroid. */
export const NODE_MARGIN = 0.015;
/** Plane depth window (m) over which nodes behind a plane fade out of the push. */
export const PLANE_FADE: readonly [number, number] = [0.18, 0.3];

export interface Distance {
  /** Signed distance (negative inside). */
  s: number;
  /** Unit direction out of the obstacle at the point. */
  n: Vec3;
  /** Plane only: 1 inside the pressed area, fading to 0 at its rim. */
  lateral: number;
}

export function obstacleDistance(p: Vec3, o: HairObstacle): Distance {
  if (o.kind === 'plane') {
    const rel = sub(p, o.point);
    const s = dot(rel, o.normal);
    const lateral = 1 - smoothstep(o.extent * 0.85, o.extent, length(sub(rel, scale(o.normal, s))));
    return { s, n: o.normal, lateral };
  }
  let c: Vec3;
  if (o.kind === 'sphere') {
    c = o.center;
  } else {
    const ab = sub(o.b, o.a);
    const t = Math.min(1, Math.max(0, dot(sub(p, o.a), ab) / Math.max(dot(ab, ab), 1e-8)));
    c = add(o.a, scale(ab, t));
  }
  const r = sub(p, c);
  const l = length(r);
  return { s: l - o.radius, n: l > 1e-6 ? scale(r, 1 / l) : [0, 1, 0], lateral: 1 };
}

/**
 * Moves `p` out of one obstacle to `margin` above its surface. `rigid` (the node as modelled, this frame) caps an
 * own-body push: a node is never kept further out than the rigid hair is.
 */
export function projectOut(p: Vec3, o: HairObstacle, margin: number, rigid?: Vec3): Vec3 {
  const d = obstacleDistance(p, o);
  let need = margin;
  if (o.kind !== 'plane' && rigid) {
    const rigidS = obstacleDistance(rigid, o).s;
    need = o.own ? ownNeed(o, margin, rigidS) : Math.min(margin, rigidS);
  }
  const push = need - d.s;
  if (push <= 0) return p;
  let k = push * d.lateral;
  if (o.kind === 'plane') k *= 1 - smoothstep(PLANE_FADE[0], PLANE_FADE[1], Math.max(-d.s, 0));
  return k > 0 ? add(p, scale(d.n, k)) : p;
}

/** The own-body cap: the rigid node's distance, but never deeper inside than the obstacle's `sink`. */
function sunk(rigidDistance: number, o: HairObstacle): number {
  return o.kind === 'capsule' && o.sink !== undefined ? Math.max(rigidDistance, -o.sink) : rigidDistance;
}

/**
 * The own-body cap of a node whose skinned position is `rigidDistance` from the obstacle: never further out than the
 * skinned hair (up to the margin, the `sink` the deepest); a `reach` capsule also holds it at the skinned hair's
 * distance, in proportion to its `hold`.
 */
function ownNeed(o: HairObstacle, margin: number, rigidDistance: number): number {
  const base = Math.min(margin, sunk(rigidDistance, o));
  if (o.kind !== 'capsule' || o.reach === undefined) return base;
  const held = Math.min(o.reach, rigidDistance) - (1 - (o.hold ?? 1)) * o.reach;
  return o.loose ? held : Math.max(base, held);
}

/** A point out of every obstacle in turn (each sees the point the previous one moved). */
export function projectAll(p: Vec3, obstacles: readonly HairObstacle[], margin: number, rigid?: Vec3): Vec3 {
  let out = p;
  for (const o of obstacles) out = projectOut(out, o, margin, rigid);
  return out;
}

// ---- PERF6: the allocation-free solver (the same operations in the same order: bit-identical results) ----------

/** Scratch of the scalar distance: signed distance, outward direction, lateral fade. */
let DS = 0;
let DNX = 0;
let DNY = 0;
let DNZ = 0;
let DLAT = 1;

/** obstacleDistance() of point (px, py, pz) into the scratch above. */
function distanceTo(px: number, py: number, pz: number, o: HairObstacle): void {
  if (o.kind === 'plane') {
    const n = o.normal;
    const r0 = px - o.point[0];
    const r1 = py - o.point[1];
    const r2 = pz - o.point[2];
    const s = r0 * n[0] + r1 * n[1] + r2 * n[2];
    DS = s;
    DNX = n[0];
    DNY = n[1];
    DNZ = n[2];
    DLAT = 1 - smoothstep(o.extent * 0.85, o.extent, Math.hypot(r0 - n[0] * s, r1 - n[1] * s, r2 - n[2] * s));
    return;
  }
  let cx: number;
  let cy: number;
  let cz: number;
  if (o.kind === 'sphere') {
    cx = o.center[0];
    cy = o.center[1];
    cz = o.center[2];
  } else {
    const ab0 = o.b[0] - o.a[0];
    const ab1 = o.b[1] - o.a[1];
    const ab2 = o.b[2] - o.a[2];
    const t = Math.min(1, Math.max(0, ((px - o.a[0]) * ab0 + (py - o.a[1]) * ab1 + (pz - o.a[2]) * ab2) / Math.max(ab0 * ab0 + ab1 * ab1 + ab2 * ab2, 1e-8)));
    cx = o.a[0] + ab0 * t;
    cy = o.a[1] + ab1 * t;
    cz = o.a[2] + ab2 * t;
  }
  const r0 = px - cx;
  const r1 = py - cy;
  const r2 = pz - cz;
  const l = Math.hypot(r0, r1, r2);
  DS = l - o.radius;
  if (l > 1e-6) {
    const inv = 1 / l;
    DNX = r0 * inv;
    DNY = r1 * inv;
    DNZ = r2 * inv;
  } else {
    DNX = 0;
    DNY = 1;
    DNZ = 0;
  }
  DLAT = 1;
}

/** projectAll() of the point at p[o..o+2] in place; the rigid node is rigid[r..r+2]. */
function projectAllAt(p: Float64Array, o: number, obstacles: readonly HairObstacle[], margin: number, rigid: Float64Array, r: number): void {
  for (const ob of obstacles) {
    distanceTo(p[o]!, p[o + 1]!, p[o + 2]!, ob);
    const s = DS;
    const nx = DNX;
    const ny = DNY;
    const nz = DNZ;
    const lateral = DLAT;
    let need = margin;
    if (ob.kind !== 'plane') {
      distanceTo(rigid[r]!, rigid[r + 1]!, rigid[r + 2]!, ob);
      need = ob.own ? ownNeed(ob, margin, DS) : Math.min(margin, DS);
    }
    const push = need - s;
    if (push <= 0) continue;
    let k = push * lateral;
    if (ob.kind === 'plane') k *= 1 - smoothstep(PLANE_FADE[0], PLANE_FADE[1], Math.max(-s, 0));
    if (k > 0) {
      p[o] = p[o]! + nx * k;
      p[o + 1] = p[o + 1]! + ny * k;
      p[o + 2] = p[o + 2]! + nz * k;
    }
  }
}

/** Puts out[o..o+2] at `len` from out[q..q+2] toward it (normalize with the rest direction as the fallback). */
function toLength(out: Float64Array, o: number, q: number, len: number, fx: number, fy: number, fz: number): void {
  const dx = out[o]! - out[q]!;
  const dy = out[o + 1]! - out[q + 1]!;
  const dz = out[o + 2]! - out[q + 2]!;
  const l = Math.hypot(dx, dy, dz);
  const ux = l > 1e-9 ? dx / l : fx;
  const uy = l > 1e-9 ? dy / l : fy;
  const uz = l > 1e-9 ? dz / l : fz;
  out[o] = out[q]! + ux * len;
  out[o + 1] = out[q + 1]! + uy * len;
  out[o + 2] = out[q + 2]! + uz * len;
}

/**
 * solveChain() on flat arrays (3 floats per node, `count` nodes): the rigid chain, the targets, the solved chain into
 * `out`. Allocates nothing; the results are bit-identical to solveChain().
 */
export function solveChainInto(rigid: Float64Array, targets: Float64Array, count: number, obstacles: readonly HairObstacle[], out: Float64Array,
  margin = NODE_MARGIN): void {
  out[0] = rigid[0]!;
  out[1] = rigid[1]!;
  out[2] = rigid[2]!;
  for (let k = 1; k < count; k++) {
    const o = k * 3;
    const q = o - 3;
    const rx = rigid[o]! - rigid[q]!;
    const ry = rigid[o + 1]! - rigid[q + 1]!;
    const rz = rigid[o + 2]! - rigid[q + 2]!;
    const len = Math.hypot(rx, ry, rz);
    // normalize(restDir) with its default fallback (0, −1, 0).
    const fx = len > 1e-9 ? rx / len : 0;
    const fy = len > 1e-9 ? ry / len : -1;
    const fz = len > 1e-9 ? rz / len : 0;
    out[o] = targets[o]!;
    out[o + 1] = targets[o + 1]!;
    out[o + 2] = targets[o + 2]!;
    toLength(out, o, q, len, fx, fy, fz);
    for (let pass = 0; pass < 3; pass++) {
      projectAllAt(out, o, obstacles, margin, rigid, o);
      toLength(out, o, q, len, fx, fy, fz);
    }
    projectAllAt(out, o, obstacles, margin, rigid, o);
  }
}

/**
 * The solved chain: the root stays on the rigid root; each node heads for its target at the rigid segment length,
 * is projected out of the obstacles and put back at the segment length (3 times), then projected once more: a strand
 * draped over an obstacle may stretch a little, it never passes through. (PERF6: through solveChainInto.)
 */
export function solveChain(rigid: readonly Vec3[], targets: readonly Vec3[], obstacles: readonly HairObstacle[], margin = NODE_MARGIN): Vec3[] {
  const n = rigid.length;
  const r = new Float64Array(n * 3);
  const t = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) {
    const target = targets[k] ?? rigid[k]!;
    for (let e = 0; e < 3; e++) {
      r[k * 3 + e] = rigid[k]![e]!;
      t[k * 3 + e] = target[e]!;
    }
  }
  const out = new Float64Array(n * 3);
  if (n > 0) solveChainInto(r, t, n, obstacles, out, margin);
  return Array.from({ length: n }, (_, k) => [out[k * 3]!, out[k * 3 + 1]!, out[k * 3 + 2]!] as Vec3);
}

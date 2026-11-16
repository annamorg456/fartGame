// Cloth colliders (SPEC §44.1, BLQ1), bed space: rounded boxes (mattress, bed frame, headboard, pillows), the floor
// plane and the body proxy capsules (CLIP1's fitted proxies, spheres as zero-length capsules) moving with the
// animation. Every contact keeps the particle `margin` off the surface (the duvet's thickness) and applies Coulomb
// friction against the collider's own motion, so a body turning over drags the cloth with it. Capsules are swept: the
// substep's start and end poses are both known, and a particle that ends up past a fast limb's axis is pushed back to
// the side it came from instead of through. Pure.

export type Vec3 = [number, number, number];

/** An axis-aligned box with rounded edges (bed space). */
export interface BoxCollider {
  min: Vec3;
  max: Vec3;
  /** Edge radius (≤ half the smallest side). */
  radius: number;
  friction: number;
}

/** Floats per capsule in the capsule arrays: a (3), b (3), radius. Radius 0 = inactive slot. */
export const CAPSULE_STRIDE = 7;

/** Scratch: the contact normal and depth of the last hit. */
let NX = 0;
let NY = 0;
let NZ = 0;

/**
 * Position-based friction for particle `o` (x = current, px = substep start) after a push-out of `depth` along the
 * last normal, against a collider point that moved by (dx, dy, dz) over the substep.
 */
function friction(x: Float64Array, px: Float64Array, o: number, depth: number, dx: number, dy: number, dz: number, mu: number): void {
  if (mu <= 0 || depth <= 0) return;
  const rx = x[o]! - px[o]! - dx;
  const ry = x[o + 1]! - px[o + 1]! - dy;
  const rz = x[o + 2]! - px[o + 2]! - dz;
  const rn = rx * NX + ry * NY + rz * NZ;
  const tx = rx - rn * NX;
  const ty = ry - rn * NY;
  const tz = rz - rn * NZ;
  const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (tl < 1e-12) return;
  const k = tl <= mu * depth ? 1 : (mu * depth) / tl;
  x[o] = x[o]! - tx * k;
  x[o + 1] = x[o + 1]! - ty * k;
  x[o + 2] = x[o + 2]! - tz * k;
}

/** Keeps particle `o` at least `margin` above the floor plane y = floorY. True on contact. */
export function collideFloor(x: Float64Array, px: Float64Array, o: number, floorY: number, margin: number, mu: number): boolean {
  const y = floorY + margin;
  const d = y - x[o + 1]!;
  if (d <= 0) return false;
  x[o + 1] = y;
  NX = 0;
  NY = 1;
  NZ = 0;
  friction(x, px, o, d, 0, 0, 0, mu);
  return true;
}

/** Signed distance of point (x, y, z) to a rounded box; sets the outward normal (NX, NY, NZ). */
export function boxDistance(box: BoxCollider, x: number, y: number, z: number): number {
  const cx = (box.min[0] + box.max[0]) / 2;
  const cy = (box.min[1] + box.max[1]) / 2;
  const cz = (box.min[2] + box.max[2]) / 2;
  const r = box.radius;
  const px = x - cx;
  const py = y - cy;
  const pz = z - cz;
  const qx = Math.abs(px) - ((box.max[0] - box.min[0]) / 2 - r);
  const qy = Math.abs(py) - ((box.max[1] - box.min[1]) / 2 - r);
  const qz = Math.abs(pz) - ((box.max[2] - box.min[2]) / 2 - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const oz = Math.max(qz, 0);
  const outside = Math.sqrt(ox * ox + oy * oy + oz * oz);
  if (outside > 1e-9) {
    NX = (ox / outside) * (px < 0 ? -1 : 1);
    NY = (oy / outside) * (py < 0 ? -1 : 1);
    NZ = (oz / outside) * (pz < 0 ? -1 : 1);
    return outside - r;
  }
  // Inside the core box: out along the nearest face.
  if (qx >= qy && qx >= qz) {
    NX = px < 0 ? -1 : 1;
    NY = 0;
    NZ = 0;
  } else if (qy >= qz) {
    NX = 0;
    NY = py < 0 ? -1 : 1;
    NZ = 0;
  } else {
    NX = 0;
    NY = 0;
    NZ = pz < 0 ? -1 : 1;
  }
  return Math.max(qx, qy, qz) - r;
}

/** Keeps particle `o` `margin` outside a static rounded box. True on contact. */
export function collideBox(x: Float64Array, px: Float64Array, o: number, box: BoxCollider, margin: number): boolean {
  const xo = x[o]!;
  const yo = x[o + 1]!;
  const zo = x[o + 2]!;
  if (xo < box.min[0] - margin || xo > box.max[0] + margin || yo < box.min[1] - margin || yo > box.max[1] + margin
    || zo < box.min[2] - margin || zo > box.max[2] + margin) return false;
  const d = boxDistance(box, xo, yo, zo);
  if (d >= margin) return false;
  const push = margin - d;
  x[o] = xo + NX * push;
  x[o + 1] = yo + NY * push;
  x[o + 2] = zo + NZ * push;
  friction(x, px, o, push, 0, 0, 0, box.friction);
  return true;
}

/**
 * Keeps particle `o` `margin` outside capsule `k`, swept from its substep-start pose (c0) to its end pose (c1). The
 * contact uses the end pose; the push direction is the particle's side relative to the capsule's axis at the start of
 * the substep whenever the particle has crossed the axis since (a fast limb would otherwise push it through).
 */
export function collideCapsule(x: Float64Array, px: Float64Array, o: number, c0: Float64Array, c1: Float64Array, k: number,
  margin: number, mu: number): boolean {
  const r = c1[k + 6]!;
  if (!(r > 0)) return false;
  const ax = c1[k]!;
  const ay = c1[k + 1]!;
  const az = c1[k + 2]!;
  const ex = c1[k + 3]! - ax;
  const ey = c1[k + 4]! - ay;
  const ez = c1[k + 5]! - az;
  const xo = x[o]!;
  const yo = x[o + 1]!;
  const zo = x[o + 2]!;
  const ee = ex * ex + ey * ey + ez * ez;
  let t = ee > 1e-12 ? ((xo - ax) * ex + (yo - ay) * ey + (zo - az) * ez) / ee : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + ex * t;
  const cy = ay + ey * t;
  const cz = az + ez * t;
  let dx = xo - cx;
  let dy = yo - cy;
  let dz = zo - cz;
  const R = r + margin;
  const dd = dx * dx + dy * dy + dz * dz;
  if (dd >= R * R) return false;
  // The same point of the capsule at the substep start, and the particle relative to it then.
  const bx = c0[k]!;
  const by = c0[k + 1]!;
  const bz = c0[k + 2]!;
  const sx = bx + (c0[k + 3]! - bx) * t;
  const sy = by + (c0[k + 4]! - by) * t;
  const sz = bz + (c0[k + 5]! - bz) * t;
  const qx = px[o]! - sx;
  const qy = px[o + 1]! - sy;
  const qz = px[o + 2]! - sz;
  const dist = Math.sqrt(dd);
  if (dist > 1e-7 && dx * qx + dy * qy + dz * qz >= 0) {
    dx /= dist;
    dy /= dist;
    dz /= dist;
  } else {
    const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
    if (ql > 1e-7) {
      dx = qx / ql;
      dy = qy / ql;
      dz = qz / ql;
    } else {
      dx = 0;
      dy = 1;
      dz = 0;
    }
  }
  const nx = cx + dx * R;
  const ny = cy + dy * R;
  const nz = cz + dz * R;
  const depth = Math.sqrt((nx - xo) ** 2 + (ny - yo) ** 2 + (nz - zo) ** 2);
  x[o] = nx;
  x[o + 1] = ny;
  x[o + 2] = nz;
  NX = dx;
  NY = dy;
  NZ = dz;
  friction(x, px, o, depth, cx - sx, cy - sy, cz - sz, mu);
  return true;
}

/**
 * Per-frame broad phase: for every particle, the capsules whose frame-swept bounds (both poses, radius + margin +
 * `slack` for the particle's own motion) contain it. CSR layout: the capsule offsets (×CAPSULE_STRIDE) of particle p
 * are list[offsets[p] … offsets[p + 1]).
 */
export class CapsuleCandidates {
  offsets: Int32Array;
  list: Int32Array;
  private bounds = new Float64Array(0);

  constructor(readonly n: number) {
    this.offsets = new Int32Array(n + 1);
    this.list = new Int32Array(Math.max(64, n * 2));
  }

  build(x: Float64Array, a: Float64Array, b: Float64Array, count: number, margin: number, slack: number): void {
    if (this.bounds.length < count * 6) this.bounds = new Float64Array(count * 6);
    const bounds = this.bounds;
    const active: number[] = [];
    for (let c = 0; c < count; c++) {
      const k = c * CAPSULE_STRIDE;
      const ra = a[k + 6]!;
      const rb = b[k + 6]!;
      if (!(rb > 0)) continue;
      const pad = Math.max(ra, rb) + margin + slack;
      const o = c * 6;
      for (let axis = 0; axis < 3; axis++) {
        const v0 = ra > 0 ? a[k + axis]! : b[k + axis]!;
        const v1 = ra > 0 ? a[k + 3 + axis]! : b[k + 3 + axis]!;
        const v2 = b[k + axis]!;
        const v3 = b[k + 3 + axis]!;
        bounds[o + axis] = Math.min(v0, v1, v2, v3) - pad;
        bounds[o + 3 + axis] = Math.max(v0, v1, v2, v3) + pad;
      }
      active.push(c);
    }
    let used = 0;
    for (let p = 0; p < this.n; p++) {
      this.offsets[p] = used;
      const px = x[p * 3]!;
      const py = x[p * 3 + 1]!;
      const pz = x[p * 3 + 2]!;
      for (const c of active) {
        const o = c * 6;
        if (px < bounds[o]! || px > bounds[o + 3]! || py < bounds[o + 1]! || py > bounds[o + 4]! || pz < bounds[o + 2]! || pz > bounds[o + 5]!) continue;
        if (used >= this.list.length) {
          const grown = new Int32Array(this.list.length * 2);
          grown.set(this.list);
          this.list = grown;
        }
        this.list[used++] = c * CAPSULE_STRIDE;
      }
    }
    this.offsets[this.n] = used;
  }
}

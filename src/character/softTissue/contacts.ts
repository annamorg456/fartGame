// Contact deformation (FLESH1, SPEC §39.2): where the body presses on something (a seat, the floor, another
// character's hand or body) the soft tissue compresses instead of passing through, with a volume-preserving bulge
// ring just outside the contact. Up to 8 primitives per character (planes and spheres), chosen by how far they press
// into the body's proxy capsules. Per vertex (deform.ts runs the same math in the skinning shader):
//   s = signed distance to the primitive (negative inside)
//   inside:  pushed out along the primitive normal by min(−s, limit), limit = mix(HARD, SOFT, softness) × body scale
//            (deep vertices — another body part far below a seat — fade out of the contact)
//   outside: within the ring width, pushed along the vertex normal by bulge × 6.75 u (1 − u)², u = s / ring
// The bulge amplitude matches the dent volume of a convex body pressed by `depth` (spherical cap ≈ π R d², band area
// 2π R × ring × ∫f = 0.5625): bulge = d² / (1.125 ring). Pure: no three.js.
import type { Capsule } from '../proxy/capsules.ts';

export type Vec3 = [number, number, number];

export const MAX_CONTACTS = 8;
/** Deepest compression of fully soft tissue (m, at a neutral body) and of bony areas. */
export const SOFT_DEPTH = 0.035;
export const HARD_DEPTH = 0.004;
/** Primitives further than this from the capsules are not candidates (m). */
export const CANDIDATE_MARGIN = 0.03;
/** Every vertex counts as at least this soft (skin over the back, calves …). */
export const BASE_SOFTNESS = 0.2;

export type ContactKind = 'plane' | 'sphere';

export interface ContactPrimitive {
  kind: ContactKind;
  /** Plane: a point on it; sphere: the center (world). */
  point: Vec3;
  /** Plane: unit normal pointing out of the obstacle, toward the body. Unused for spheres. */
  normal: Vec3;
  /** Sphere radius (m). */
  radius: number;
  /** Plane: radius of the pressed area around `point` (m); the floor uses a large value. */
  extent: number;
  /** What it is (debug, tests): 'floor', 'surface', 'hand:<id>:l', 'body:<id>:<capsule>' … */
  source: string;
}

export interface ResolvedContact extends ContactPrimitive {
  /** Estimated press depth into the body (m, ≥ 0). */
  depth: number;
  /** Bulge ring width (m) and amplitude (m). */
  ring: number;
  bulge: number;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function segmentPointDistance(a: Vec3, b: Vec3, p: Vec3): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]));
}

/** How far a primitive presses into the capsules (m; negative = that far away). */
export function penetration(prim: ContactPrimitive, capsules: readonly Capsule[]): number {
  let best = -Infinity;
  for (const c of capsules) {
    if (prim.kind === 'sphere') {
      best = Math.max(best, c.radius + prim.radius - segmentPointDistance(c.a, c.b, prim.point));
      continue;
    }
    const da = dot(sub(c.a, prim.point), prim.normal);
    const db = dot(sub(c.b, prim.point), prim.normal);
    const low = da < db ? c.a : c.b;
    const d = Math.min(da, db);
    const rel = sub(low, prim.point);
    const lateral = len(sub(rel, [prim.normal[0] * d, prim.normal[1] * d, prim.normal[2] * d]));
    if (lateral > prim.extent + c.radius) continue;
    // A capsule far below a seat is another body part (legs under the seat edge), not a contact.
    if (d < -(c.radius + 0.12)) continue;
    best = Math.max(best, c.radius - d);
  }
  return best;
}

export const ringWidth = (depth: number): number => 0.02 + 1.5 * depth;
export const bulgeAmplitude = (depth: number, ring: number): number => (ring > 0 ? (depth * depth) / (1.125 * ring) : 0);

/**
 * The primitives that touch the body (within CANDIDATE_MARGIN of its capsules), the deepest first, at most `max`.
 * `maxDepth` caps the press depth used for the bulge (the softest tissue cannot compress further).
 */
export function selectContacts(candidates: readonly ContactPrimitive[], capsules: readonly Capsule[], maxDepth = SOFT_DEPTH, max = MAX_CONTACTS): ResolvedContact[] {
  const scored = candidates
    .map((prim) => ({ prim, pen: penetration(prim, capsules) }))
    .filter((c) => c.pen > -CANDIDATE_MARGIN)
    .sort((a, b) => b.pen - a.pen || a.prim.source.localeCompare(b.prim.source))
    .slice(0, max);
  return scored.map(({ prim, pen }) => {
    const depth = Math.min(maxDepth, Math.max(0, pen));
    const ring = ringWidth(depth);
    return { ...prim, depth, ring, bulge: bulgeAmplitude(depth, ring) };
  });
}

/** Compression limit of a vertex with soft weight `soft` (0–1) on a body with dent scale `scale`. */
export const dentLimit = (soft: number, scale: number): number =>
  (HARD_DEPTH + (SOFT_DEPTH - HARD_DEPTH) * Math.max(BASE_SOFTNESS, Math.min(1, soft))) * scale;

/**
 * CPU mirror of the shader deformation (tests, QA): world position `p`, unit normal `n`, soft weight, the resolved
 * contacts and the body's dent scale. Returns the deformed position and normal.
 */
export function deformPoint(p: Vec3, n: Vec3, soft: number, contacts: readonly ResolvedContact[], scale = 1): { p: Vec3; n: Vec3 } {
  const limit = dentLimit(soft, scale);
  const bulgeSoft = 0.3 + 0.7 * Math.min(1, Math.max(0, soft));
  const push: Vec3 = [0, 0, 0];
  let flat = 0;
  let flatN: Vec3 = [0, 0, 0];
  for (const c of contacts) {
    let normal: Vec3;
    let s: number;
    let lateral = 1;
    if (c.kind === 'plane') {
      normal = c.normal;
      const rel = sub(p, c.point);
      s = dot(rel, normal);
      const lat = len(sub(rel, [normal[0] * s, normal[1] * s, normal[2] * s]));
      lateral = 1 - smoothstep(c.extent * 0.85, c.extent, lat);
    } else {
      const r = sub(p, c.point);
      const l = Math.max(len(r), 1e-5);
      normal = [r[0] / l, r[1] / l, r[2] / l];
      s = l - c.radius;
    }
    if (lateral <= 0) continue;
    if (s < 0) {
      const pen = -s;
      const amount = Math.min(pen, limit) * (1 - smoothstep(0.08, 0.14, pen)) * lateral;
      for (let i = 0; i < 3; i++) push[i]! += normal[i]! * amount;
      const f = smoothstep(0, 0.003, amount);
      if (f > flat) {
        flat = f;
        flatN = [-normal[0], -normal[1], -normal[2]];
      }
    } else if (s < c.ring && c.bulge > 0) {
      const u = s / c.ring;
      const b = c.bulge * 6.75 * u * (1 - u) * (1 - u) * lateral * bulgeSoft;
      for (let i = 0; i < 3; i++) push[i]! += n[i]! * b;
    }
  }
  const out: Vec3 = [p[0] + push[0], p[1] + push[1], p[2] + push[2]];
  if (flat <= 0) return { p: out, n };
  const m: Vec3 = [n[0] + (flatN[0] - n[0]) * flat * 0.85, n[1] + (flatN[1] - n[1]) * flat * 0.85, n[2] + (flatN[2] - n[2]) * flat * 0.85];
  const l = len(m) || 1;
  return { p: out, n: [m[0] / l, m[1] / l, m[2] / l] };
}

/** Distance from point (px, py, pz) to segment a–b: segmentPointDistance's exact operations, without arrays. */
function segmentDistance(a: Vec3, b: Vec3, px: number, py: number, pz: number): number {
  const ab0 = b[0] - a[0];
  const ab1 = b[1] - a[1];
  const ab2 = b[2] - a[2];
  const l2 = ab0 * ab0 + ab1 * ab1 + ab2 * ab2;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((px - a[0]) * ab0 + (py - a[1]) * ab1 + (pz - a[2]) * ab2) / l2)) : 0;
  return Math.hypot(px - (a[0] + ab0 * t), py - (a[1] + ab1 * t), pz - (a[2] + ab2 * t));
}

/** PERF6: a sphere around a set of capsule axes (their endpoints) and the largest radius. */
interface Bounds {
  x: number;
  y: number;
  z: number;
  /** Reach of the axes from the center. */
  reach: number;
  radius: number;
}

function boundsOf(capsules: readonly Capsule[]): Bounds {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const c of capsules) {
    x += c.a[0] + c.b[0];
    y += c.a[1] + c.b[1];
    z += c.a[2] + c.b[2];
  }
  const n = Math.max(1, capsules.length * 2);
  x /= n;
  y /= n;
  z /= n;
  let reach = 0;
  let radius = 0;
  for (const c of capsules) {
    reach = Math.max(reach, Math.hypot(c.a[0] - x, c.a[1] - y, c.a[2] - z), Math.hypot(c.b[0] - x, c.b[1] - y, c.b[2] - z));
    radius = Math.max(radius, c.radius);
  }
  return { x, y, z, reach, radius };
}

/** Rounding slack of the broad phase (m): far above float error, far below anything that matters. */
const BROAD_SLACK = 1e-6;

/**
 * Spheres standing in for another character's body near this one: each of its capsules becomes a sphere at the point
 * of its axis closest to this body's nearest capsule (radius + `bias`; a weight bias makes stacked characters press).
 * PERF6: a capsule that cannot come within CANDIDATE_MARGIN + bias of the body's bounding sphere is skipped before the
 * sampled search (that search would drop it too), and the search allocates nothing: the same spheres as before.
 */
export function capsuleSpheres(other: readonly Capsule[], self: readonly Capsule[], source: string, bias = 0): ContactPrimitive[] {
  const out: ContactPrimitive[] = [];
  if (self.length === 0) return out;
  const body = boundsOf(self);
  for (const c of other) {
    // Lower bound of every sampled distance: the axis midpoint's distance to the body sphere, less both reaches.
    const mx = (c.a[0] + c.b[0]) / 2;
    const my = (c.a[1] + c.b[1]) / 2;
    const mz = (c.a[2] + c.b[2]) / 2;
    const half = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]) / 2;
    const lower = Math.hypot(mx - body.x, my - body.y, mz - body.z) - half - body.reach - body.radius;
    if (lower - c.radius > CANDIDATE_MARGIN + bias + BROAD_SLACK) continue;
    let bestT = 0;
    let bestD = Infinity;
    // The closest point of the other capsule's axis to any of our capsules (sampled; capsules are short).
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const qx = c.a[0] + (c.b[0] - c.a[0]) * t;
      const qy = c.a[1] + (c.b[1] - c.a[1]) * t;
      const qz = c.a[2] + (c.b[2] - c.a[2]) * t;
      for (const s of self) {
        const d = segmentDistance(s.a, s.b, qx, qy, qz) - s.radius;
        if (d < bestD) {
          bestD = d;
          bestT = t;
        }
      }
    }
    if (bestD - c.radius > CANDIDATE_MARGIN + bias) continue;
    const point: Vec3 = [c.a[0] + (c.b[0] - c.a[0]) * bestT, c.a[1] + (c.b[1] - c.a[1]) * bestT, c.a[2] + (c.b[2] - c.a[2]) * bestT];
    out.push({ kind: 'sphere', point, normal: [0, 1, 0], radius: c.radius + bias, extent: 0, source: `${source}:${c.id}` });
  }
  return out;
}

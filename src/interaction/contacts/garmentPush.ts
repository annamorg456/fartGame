// Garment push-out (CLIP2, SPEC §41): clothes near a contact are pushed out of the contact primitives FLESH1 already
// sends to the skinning shader (the floor, the seat or mattress plane, the backrest, other characters' bodies and
// hands), so a sleeve pressed on a couch or a skirt under a sitter rests on the surface instead of passing through it.
// The garment ends up its own rest gap above the surface (clamped to a few millimetres), so it keeps that gap over the
// dented body below it; only the floor is a plain stop (shoes must not float). Loose garments (with `pose_sit` /
// `pose_lie` correctives) reach deeper while those correctives are on, so seated hems come up onto the seat or the lap.
// Primitives apply one after another (each sees the point the previous one moved), so overlapping spheres do not add
// up. This module is the CPU mirror of the GLSL in character/materials/contactPush.ts (tests, QA). Pure.
import type { ContactPrimitive, Vec3 } from '../../character/softTissue/contacts.ts';

/** A pressed garment sits this far above the surface at least / at most (its rest gap to the body, clamped; m). */
export const GARMENT_GAP_MIN = 0.0015;
export const GARMENT_GAP_MAX = 0.006;
/** Rest gaps are measured this far (m); vertices with no body vertex nearer count as this far (loose hems). */
export const GARMENT_GAP_REACH = 0.2;
/** Depth windows (m) over which a vertex fades out of the push: tight garments, loose ones while seated or lying. */
export const PUSH_FADE_TIGHT: readonly [number, number] = [0.08, 0.14];
export const PUSH_FADE_LOOSE: readonly [number, number] = [0.14, 0.24];
/** Planes wider than this are the floor (FLESH1 gives it an extent of 1000 m): a stop, no gap. */
export const FLOOR_EXTENT = 100;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** The offset of a pressed garment vertex above a contact surface: its rest gap, clamped. */
export const garmentOffset = (gap: number): number => clamp(gap, GARMENT_GAP_MIN, GARMENT_GAP_MAX);

/** Depth fade window for a vertex of looseness 0 (tight) … 1 (loose garment with its pose corrective fully on). */
export function pushFade(loose: number): [number, number] {
  const l = clamp(loose, 0, 1);
  return [mix(PUSH_FADE_TIGHT[0], PUSH_FADE_LOOSE[0], l), mix(PUSH_FADE_TIGHT[1], PUSH_FADE_LOOSE[1], l)];
}

/** Signed distance of `p` to a primitive (negative inside), the push direction and the lateral fade of a plane. */
export function primitiveDistance(p: Vec3, c: ContactPrimitive): { s: number; n: Vec3; lateral: number } {
  if (c.kind === 'plane') {
    const n = c.normal;
    const rel: Vec3 = [p[0] - c.point[0], p[1] - c.point[1], p[2] - c.point[2]];
    const s = rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2];
    const lat = Math.hypot(rel[0] - n[0] * s, rel[1] - n[1] * s, rel[2] - n[2] * s);
    return { s, n, lateral: 1 - smoothstep(c.extent * 0.85, c.extent, lat) };
  }
  const r: Vec3 = [p[0] - c.point[0], p[1] - c.point[1], p[2] - c.point[2]];
  const l = Math.max(Math.hypot(r[0], r[1], r[2]), 1e-5);
  return { s: l - c.radius, n: [r[0] / l, r[1] / l, r[2] / l], lateral: 1 };
}

/**
 * Moves one garment vertex (world, after the FLESH1 dent) out of the contacts. `gap` is its rest distance to the body
 * (m), `loose` its looseness (the garment's loose flag × the character's sit/lie corrective weight).
 */
export function garmentPushPoint(p: Vec3, gap: number, loose: number, contacts: readonly ContactPrimitive[]): Vec3 {
  if (!(gap > 0)) return p;
  const out: Vec3 = [p[0], p[1], p[2]];
  const offset = garmentOffset(gap);
  const [fa, fb] = pushFade(loose);
  for (const c of contacts) {
    const { s, n, lateral } = primitiveDistance(out, c);
    const off = c.kind === 'plane' && c.extent > FLOOR_EXTENT ? 0 : offset;
    const need = off - s;
    if (lateral <= 0 || need <= 0) continue;
    const k = need * (1 - smoothstep(fa, fb, Math.max(-s, 0))) * lateral;
    out[0] += n[0] * k;
    out[1] += n[1] * k;
    out[2] += n[2] * k;
  }
  return out;
}

/**
 * Per-vertex garment data (attribute `ssGarment`): x = rest gap to the body (m, > 0 marks a garment; nearest body vertex
 * distance, GARMENT_GAP_REACH when none is near), y = 1 for loose garments (with pose correctives), else 0.
 */
export function garmentAttribute(distances: ArrayLike<number>, loose: boolean): Float32Array {
  const out = new Float32Array(distances.length * 2);
  for (let i = 0; i < distances.length; i++) {
    const d = distances[i]!;
    out[i * 2] = Number.isFinite(d) ? clamp(d, 1e-4, GARMENT_GAP_REACH) : GARMENT_GAP_REACH;
    out[i * 2 + 1] = loose ? 1 : 0;
  }
  return out;
}

// Hair push-out (CLIP2, SPEC §41): a cheap collision for hair cards in the vertex shader. Each card vertex is pushed
// along the contact normal out of (in this order) the character's own neck, chest and shoulders, the hair-only planes
// (the pillow under the head), and FLESH1's contact primitives (seat backs, seat and mattress planes, the floor, other
// characters' bodies and hands), so long hair lies on a pillow or a shoulder instead of passing through it. The own
// capsules are the §28.3 proxies shrunk so they stay inside the body at rest (hair modelled lying on the back is left
// alone); planes fade out for vertices far behind them, other bodies' spheres for vertices deep inside them (follow-up
// #65). CPU mirror of the GLSL in character/materials/contactPush.ts.
// Pure: no three.js.
import type { Capsule } from '../../character/proxy/capsules.ts';
import type { ContactPrimitive, Vec3 } from '../../character/softTissue/contacts.ts';
import type { BedSupport } from '../../blanket/model.ts';
import { primitiveDistance } from './garmentPush.ts';

/** Hair rests this far above a surface (m). */
export const HAIR_OFFSET = 0.003;
/**
 * Follow-up #65: depth window (m) over which hair inside another body's contact sphere fades out of the push. The
 * spheres are coarser than the skin (a glute sphere reaches past the buttock), and pushing a vertex deep inside one all
 * the way out moved it along that body's normal, into its own head: a man's short hair under a woman's bottom vanished
 * under his scalp ("half bald"). Within 5 mm a vertex is pushed fully, from 2.5 cm on not at all (at most about 9 mm).
 */
export const HAIR_SPHERE_FADE: readonly [number, number] = [0.005, 0.025];
/** Depth window (m) over which hair behind a plane fades out of the push (another part of the scene, not a contact). */
export const HAIR_PLANE_FADE: readonly [number, number] = [0.18, 0.3];
/** Own capsules: neck radius from the head's, and how far the chest and upper arms shrink to stay inside the body. */
const NECK_FROM_HEAD = 0.45;
const CHEST_SHRINK = 0.45;
const ARM_SHRINK = 0.9;

export interface PushCapsule {
  id: string;
  a: Vec3;
  b: Vec3;
  radius: number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The character's own neck, chest and shoulders for its hair (world; from this frame's posed proxy capsules). */
export function hairSelfCapsules(capsules: readonly Capsule[]): PushCapsule[] {
  const by = new Map(capsules.map((c) => [c.id, c]));
  const out: PushCapsule[] = [];
  const chest = by.get('chest');
  const head = by.get('head');
  if (chest && head) out.push({ id: 'neck', a: chest.b, b: head.a, radius: head.radius * NECK_FROM_HEAD });
  if (chest) out.push({ id: 'chest', a: chest.a, b: chest.b, radius: chest.radius * CHEST_SHRINK });
  for (const id of ['upperarm_l', 'upperarm_r']) {
    const c = by.get(id);
    if (c) out.push({ id, a: c.a, b: c.b, radius: c.radius * ARM_SHRINK });
  }
  return out;
}

/**
 * The pillow under a head lying on a bed, in bed space: a plane at the pillow top around the head's position clamped
 * into the pillow area, as wide as half the area's depth; null when the bed has no pillows or the head is not over
 * them (or far above them).
 */
export function pillowPlane(support: BedSupport, head: Vec3): ContactPrimitive | null {
  const p = support.pillowArea;
  if (p.minX > p.maxX || p.minZ > p.maxZ) return null;
  const x = Math.min(p.maxX, Math.max(p.minX, head[0]));
  const z = Math.min(p.maxZ, Math.max(p.minZ, head[2]));
  const extent = (p.maxZ - p.minZ) / 2 + 0.04;
  if (Math.hypot(head[0] - x, head[2] - z) > extent || head[1] - p.top > 0.35) return null;
  return { kind: 'plane', point: [x, p.top, z], normal: [0, 1, 0], radius: 0, extent, source: 'pillow' };
}

/** Moves a point out of a capsule to its surface plus `offset` (no-op outside). */
export function pushOutOfCapsule(p: Vec3, c: PushCapsule, offset: number): Vec3 {
  const ab: Vec3 = [c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]];
  const l2 = Math.max(ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], 1e-8);
  const t = Math.min(1, Math.max(0, ((p[0] - c.a[0]) * ab[0] + (p[1] - c.a[1]) * ab[1] + (p[2] - c.a[2]) * ab[2]) / l2));
  const r: Vec3 = [p[0] - c.a[0] - ab[0] * t, p[1] - c.a[1] - ab[1] * t, p[2] - c.a[2] - ab[2] * t];
  const l = Math.hypot(r[0], r[1], r[2]);
  const need = c.radius + offset - l;
  if (need <= 0 || l < 1e-5) return p;
  return [p[0] + (r[0] / l) * need, p[1] + (r[1] / l) * need, p[2] + (r[2] / l) * need];
}

/** Moves a point out of a contact primitive (planes and, follow-up #65, spheres fade with depth). */
export function pushOutOfPrimitive(p: Vec3, c: ContactPrimitive, offset: number): Vec3 {
  const { s, n, lateral } = primitiveDistance(p, c);
  const need = offset - s;
  if (lateral <= 0 || need <= 0) return p;
  const window = c.kind === 'plane' ? HAIR_PLANE_FADE : HAIR_SPHERE_FADE;
  const fade = 1 - smoothstep(window[0], window[1], Math.max(-s, 0));
  const k = need * fade * lateral;
  return [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k];
}

/** One hair vertex (world): own capsules, then the hair planes, then FLESH1's contacts. */
export function hairPushPoint(p: Vec3, self: readonly PushCapsule[], planes: readonly ContactPrimitive[], contacts: readonly ContactPrimitive[]): Vec3 {
  let out = p;
  for (const c of self) out = pushOutOfCapsule(out, c, HAIR_OFFSET);
  for (const c of planes) out = pushOutOfPrimitive(out, c, HAIR_OFFSET);
  for (const c of contacts) out = pushOutOfPrimitive(out, c, HAIR_OFFSET);
  return out;
}

// Soft contact on the lean runtime (the user, 2026-11-30: "how can we fix ALL the noclip, the nearness issues"): bodies and
// soft furniture give way instead of passing through each other. Nothing is simulated: a vertex shader moves what is soft
// out of what is pressed into it, each frame, from the pose as it is.
//   flesh      a body's soft parts (hips, thighs, trunk, upper arms; the skin and the clothes over it alike) go round the
//              other's head (its exact outline: a radius per direction, measured on the baked head and the hair close to it)
//              and round the other's hands, feet, shins (capsules along the bones, measured on the baked body)
//   dents      soft furniture (pillows, the mattress, the couch, the chair pads: SOFT in house.ts) goes round everybody's
//              capsules
// One rule for both, with a short soft shoulder: a point at signed distance d of the presser goes to
// (d + sqrt(d^2 + k^2)) / 2 of it, so what was inside ends just outside, in the same order, and nothing creases at the rim.
// Pure geometry here (the shaders are materials.ts); no React.
import { BufferAttribute, type DataTexture, Matrix3, Matrix4, type Skeleton, type SkinnedMesh, Vector3, Vector4 } from 'three';
import type { BodyContact, Capsule } from './bodyContact.ts';
import { emptyHead, headRadius } from './headMap.ts';

export { headRadius } from './headMap.ts';

/** Capsules in the shaders: pressing one body's flesh, and denting the furniture. */
export const FLESH_CAPS = 12;
export const DENT_CAPS = 48;
/** The soft shoulder (m): flesh, furniture. */
export const FLESH_SOFT = 0.012;
export const DENT_SOFT = 0.02;
/** The furthest a vertex is moved (m): what is deeper stays (a limb right through, not a press). */
export const FLESH_MAX = 0.085;
export const DENT_MAX = 0.16;

/** Where a point at signed distance `d` (negative: inside) ends up: its new distance. */
export function pressed(d: number, k: number): number {
  return 0.5 * (d + Math.sqrt(d * d + k * k));
}

const SOFTNESS: ReadonlyArray<[RegExp, number]> = [
  [/^pelvis/, 1], [/^spine_01/, 1], [/^spine_02/, 0.95], [/^spine_03/, 0.9], [/^clavicle/, 0.7], [/^thigh/, 1], [/^calf/, 0.6], [/^upperarm/, 0.8], [/^lowerarm/, 0.3],
];
const softOf = (bone: string): number => SOFTNESS.find(([r]) => r.test(bone))?.[1] ?? 0;

/** The flesh uniforms of one body (shared by its materials). */
export interface FleshUniforms {
  fleshOn: { value: number };
  fleshN: { value: number };
  fleshA: { value: Vector4[] };
  fleshB: { value: Vector4[] };
  headOn: { value: number };
  headMap: { value: DataTexture };
  headM: { value: Matrix4 };
  headC: { value: Vector3 };
}

export function fleshUniforms(): FleshUniforms {
  return {
    fleshOn: { value: 0 }, fleshN: { value: 0 }, headOn: { value: 0 },
    fleshA: { value: Array.from({ length: FLESH_CAPS }, () => new Vector4()) }, fleshB: { value: Array.from({ length: FLESH_CAPS }, () => new Vector4()) },
    headMap: { value: emptyHead() }, headM: { value: new Matrix4() }, headC: { value: new Vector3() },
  };
}

/** The furniture's dents (one set for every soft piece). */
export const DENTS = {
  dentN: { value: 0 },
  dentA: { value: Array.from({ length: DENT_CAPS }, () => new Vector4()) },
  dentB: { value: Array.from({ length: DENT_CAPS }, () => new Vector4()) },
};

/** Marks a skinned geometry's soft vertices (`soft`, by the bones that move them); once per geometry. */
export function markSoft(mesh: SkinnedMesh, skeleton: Skeleton): void {
  const g = mesh.geometry;
  if (g.getAttribute('soft')) return;
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  if (!si || !sw) return;
  const soft = skeleton.bones.map((b) => softOf(b.name));
  const out = new Float32Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += sw.getComponent(i, k) * (soft[si.getComponent(i, k)] ?? 0);
    out[i] = Math.min(1, s);
  }
  g.setAttribute('soft', new BufferAttribute(out, 1));
}

// ---- Who presses whom --------------------------------------------------------------------------------------------

/** On a girl's flesh: his head's outline, and these of his. (His trunk and arms give way to her limbs instead.) */
const ON_HER: ReadonlySet<Capsule['part']> = new Set(['neck', 'hand', 'forearm']);
/** On his flesh: her limbs and hips. */
const ON_HIM: ReadonlySet<Capsule['part']> = new Set(['thigh', 'shin', 'foot', 'hand', 'forearm', 'hips']);

interface Body {
  contact: BodyContact | null;
  flesh: FleshUniforms;
  group: { visible: boolean };
}

const REACH = 0.9;

function pressBy(flesh: FleshUniforms, capsules: ReadonlyArray<Capsule>, parts: ReadonlySet<Capsule['part']>, middle: Vector3): void {
  for (const c of capsules) {
    if (!parts.has(c.part) || flesh.fleshN.value >= FLESH_CAPS) continue;
    if (c.a.distanceTo(middle) > REACH && c.b.distanceTo(middle) > REACH) continue;
    const i = flesh.fleshN.value++;
    flesh.fleshA.value[i]!.set(c.a.x, c.a.y, c.a.z, c.ra);
    flesh.fleshB.value[i]!.set(c.b.x, c.b.y, c.b.z, c.rb);
  }
}

const mid = new Vector3();

function middleOf(c: BodyContact): Vector3 {
  const hips = c.capsules.find((k) => k.part === 'hips');
  return hips ? mid.copy(hips.a).add(hips.b).multiplyScalar(0.5) : mid.set(0, -99, 0);
}

/** The flesh of him and the girls, for this frame's poses (`on`: a session or a cut scene; free roam needs none). */
export function pressBodies(him: Body | null, girls: readonly Body[], on: boolean): void {
  for (const b of [him, ...girls]) {
    if (!b) continue;
    b.flesh.fleshOn.value = 0;
    b.flesh.fleshN.value = 0;
    b.flesh.headOn.value = 0;
  }
  if (!on || !him?.contact) return;
  him.contact.update();
  for (const g of girls) {
    if (!g.contact || !g.group.visible) continue;
    g.contact.update();
    const near = middleOf(g.contact).clone();
    if (middleOf(him.contact).distanceTo(near) > 1.6) continue;
    g.flesh.fleshOn.value = 1;
    pressBy(g.flesh, him.contact.capsules, ON_HER, near);
    if (him.contact.head) {
      g.flesh.headOn.value = 1;
      g.flesh.headMap.value = him.contact.head.texture;
      him.contact.headMatrix(g.flesh.headM.value);
      g.flesh.headC.value.copy(him.contact.head.centre);
    }
    him.flesh.fleshOn.value = 1;
    pressBy(him.flesh, g.contact.capsules, ON_HIM, middleOf(him.contact));
  }
}

/** The dents of everybody who is low (sitting, lying, kneeling) into the soft furniture; where their middles are. */
export function dentFurniture(bodies: readonly Body[]): Vector3[] {
  const low: Vector3[] = [];
  let n = 0;
  for (const b of bodies) {
    if (!b.contact) continue;
    b.contact.update();
    if (middleOf(b.contact).y > 1.02) continue;
    low.push(middleOf(b.contact).clone());
    for (const c of b.contact.capsules) {
      if (n >= DENT_CAPS) break;
      if (c.part === 'fingers') continue;
      DENTS.dentA.value[n]!.set(c.a.x, c.a.y, c.a.z, c.ra);
      DENTS.dentB.value[n]!.set(c.b.x, c.b.y, c.b.z, c.rb);
      n++;
    }
  }
  DENTS.dentN.value = n;
  return low;
}

// ---- The same rule on the CPU (the checker, tests) ---------------------------------------------------------------

export interface PressState {
  caps: ReadonlyArray<{ a: Vector3; b: Vector3; ra: number; rb: number }>;
  head: { radii: Float32Array; matrix: Matrix4; centre: Vector3 } | null;
}

const P0 = new Vector3();
const AB = new Vector3();
const C0 = new Vector3();
const N3 = new Matrix3();

/** Moves a world point as the flesh shader does (`soft` 0 to 1). */
export function pressPoint(p: Vector3, soft: number, s: PressState, k = FLESH_SOFT, max = FLESH_MAX): Vector3 {
  if (soft <= 0) return p;
  if (s.head) {
    P0.copy(p).applyMatrix4(s.head.matrix).sub(s.head.centre);
    const l = P0.length();
    if (l < 0.26 && l > 1e-4) {
      const d = l - headRadius(s.head.radii, P0.x, P0.y, P0.z);
      if (d < 0.04) {
        N3.setFromMatrix4(s.head.matrix).transpose();
        p.addScaledVector(P0.multiplyScalar(1 / l).applyMatrix3(N3), Math.min(max, pressed(d, k) - d) * soft);
      }
    }
  }
  for (const c of s.caps) {
    AB.copy(c.b).sub(c.a);
    const h = Math.max(0, Math.min(1, C0.copy(p).sub(c.a).dot(AB) / Math.max(1e-6, AB.lengthSq())));
    C0.copy(c.a).addScaledVector(AB, h);
    P0.copy(p).sub(C0);
    const l = P0.length();
    const d = l - (c.ra + (c.rb - c.ra) * h);
    if (d < 0.04 && l > 1e-4) p.addScaledVector(P0.multiplyScalar(1 / l), Math.min(max, pressed(d, k) - d) * soft);
  }
  return p;
}

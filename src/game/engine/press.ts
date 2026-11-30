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
import {
  DataTexture, DataUtils, HalfFloatType, LinearFilter, Matrix3, Matrix4, type Object3D, RedFormat, RepeatWrapping, type Skeleton, type SkinnedMesh, Vector3, Vector4,
  BufferAttribute, ClampToEdgeWrapping,
} from 'three';


/** Capsules in the shaders: pressing one body's flesh, and denting the furniture. */
export const FLESH_CAPS = 12;
export const DENT_CAPS = 48;
/** The soft shoulder (m): flesh, furniture. */
export const FLESH_SOFT = 0.012;
export const DENT_SOFT = 0.02;
/** The furthest a vertex is moved (m): what is deeper stays (a limb right through, not a press). */
export const FLESH_MAX = 0.085;
export const DENT_MAX = 0.16;

/** The head's outline: columns round it, rows from its crown to its neck. */
export const HEAD_COLS = 128;
export const HEAD_ROWS = 64;

/** Where a point at signed distance `d` (negative: inside) ends up: its new distance. */
export function pressed(d: number, k: number): number {
  return 0.5 * (d + Math.sqrt(d * d + k * k));
}

// ---- The head's outline ------------------------------------------------------------------------------------------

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

function headTexture(radii: Float32Array): DataTexture {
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

// ---- A body's capsules -------------------------------------------------------------------------------------------

export interface Capsule {
  /** The side of a limb (none: the trunk, the head). */
  side?: 'l' | 'r';
  /** What it is (for the rules of who presses whom). */
  part: 'head' | 'neck' | 'shoulders' | 'chest' | 'belly' | 'hips' | 'thigh' | 'shin' | 'foot' | 'upperarm' | 'forearm' | 'hand' | 'fingers';
  a: Vector3;
  b: Vector3;
  ra: number;
  rb: number;
}

interface CapsuleRig {
  side?: 'l' | 'r';
  part: Capsule['part'];
  bone: number;
  boneB: number;
  /** Bone-space end points (the bind pose's). */
  a: Vector3;
  b: Vector3;
  ra: number;
  rb: number;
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

let noHead: DataTexture | null = null;
const emptyHead = (): DataTexture => (noHead ??= headTexture(new Float32Array(HEAD_COLS * HEAD_ROWS)));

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

const tmpM = new Matrix4();
const tmpV = new Vector3();

/** A character's contact geometry, measured on its baked meshes in the bind pose (character.ts setParts). */
export class BodyContact {
  private readonly rig: CapsuleRig[] = [];
  private headBone = -1;
  private readonly headBind = new Matrix4();
  head: HeadMap | null = null;
  readonly capsules: Capsule[] = [];
  /** The undersides of the feet (heel and ball): where they touch the floor. */
  readonly soles: Array<{ side: 'l' | 'r'; bone: number; local: Vector3; at: Vector3 }> = [];

  /** `bindFrame`: the group's world matrix when the meshes were bound (the skeleton's inverses are of that moment). */
  constructor(private readonly skeleton: Skeleton, skin: readonly SkinnedMesh[], cards: readonly SkinnedMesh[], eyes: readonly SkinnedMesh[], private readonly bindFrame: Matrix4, wantHead: boolean) {
    const toChar = new Matrix4().copy(bindFrame).invert();
    const names = skeleton.bones.map((b) => b.name);
    const bindPos = skeleton.boneInverses.map((m) => new Vector3().setFromMatrixPosition(tmpM.copy(m).invert()).applyMatrix4(toChar));
    const at = (n: string): number => names.indexOf(n);
    this.headBone = at('head');
    // Every skin vertex in character space, with its strongest bone.
    const points: Array<{ p: Vector3; bone: number }> = [];
    for (const m of skin) {
      const pos = m.geometry.getAttribute('position');
      const si = m.geometry.getAttribute('skinIndex');
      const sw = m.geometry.getAttribute('skinWeight');
      for (let i = 0; i < pos.count; i++) {
        let best = -1;
        let w = 0;
        for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > w) {
          w = sw.getComponent(i, k);
          best = si.getComponent(i, k);
        }
        points.push({ p: new Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.bindMatrix).applyMatrix4(toChar), bone: best });
      }
    }
    const byBone = (re: RegExp): Vector3[] => points.filter((q) => re.test(names[q.bone] ?? '')).map((q) => q.p);
    const seg = (part: Capsule['part'], re: RegExp, a: Vector3, b: Vector3, boneA: number, boneB: number, q = 0.8, grow = 0): void => {
      const pts = byBone(re);
      if (!pts.length || boneA < 0) return;
      const ab = b.clone().sub(a);
      const len2 = ab.lengthSq() || 1e-6;
      const near: number[] = [];
      const far: number[] = [];
      for (const p of pts) {
        const h = tmpV.copy(p).sub(a).dot(ab) / len2;
        if (h < -0.25 || h > 1.25) continue;
        const k = Math.max(0, Math.min(1, h));
        const d = tmpV.copy(a).addScaledVector(ab, k).distanceTo(p);
        (k < 0.5 ? near : far).push(d);
      }
      const pct = (l: number[]): number => (l.length ? l.sort((x, y) => x - y)[Math.min(l.length - 1, Math.floor(l.length * q))]! : 0);
      const ra = pct(near) || pct(far);
      const rb = pct(far) || ra;
      const inv = (i: number): Matrix4 => new Matrix4().copy(skeleton.boneInverses[i]!).multiply(bindFrame);
      this.rig.push({ part, bone: boneA, boneB, a: a.clone().applyMatrix4(inv(boneA)), b: b.clone().applyMatrix4(inv(boneB)), ra: ra + grow, rb: rb + grow });
    };
    const P = (n: string): Vector3 => bindPos[at(n)] ?? new Vector3();
    // The trunk is wider than deep: capsules across it, at four heights, inset by the depth's half.
    const across = (part: Capsule['part'], bone: string, re: RegExp): void => {
      const i = at(bone);
      const pts = byBone(re);
      if (i < 0 || pts.length < 10) return;
      const c = pts.reduce((s, p) => s.add(p), new Vector3()).multiplyScalar(1 / pts.length);
      const xs = pts.map((p) => Math.abs(p.x - c.x)).sort((a, b) => a - b);
      const zs = pts.map((p) => Math.abs(p.z - c.z)).sort((a, b) => a - b);
      const half = xs[Math.floor(xs.length * 0.9)]!;
      const r = Math.max(0.06, zs[Math.floor(zs.length * 0.85)]!);
      const dx = Math.max(0.005, half - r);
      const inv = new Matrix4().copy(skeleton.boneInverses[i]!).multiply(bindFrame);
      this.rig.push({ part, bone: i, boneB: i, a: new Vector3(c.x + dx, c.y, c.z).applyMatrix4(inv), b: new Vector3(c.x - dx, c.y, c.z).applyMatrix4(inv), ra: r, rb: r });
    };
    across('hips', 'pelvis', /^pelvis/);
    across('belly', 'spine_01', /^spine_01/);
    across('chest', 'spine_02', /^spine_02/);
    across('chest', 'spine_03', /^spine_03/);
    if (at('upperarm_l') >= 0) seg('shoulders', /^clavicle/, P('upperarm_l'), P('upperarm_r'), at('upperarm_l'), at('upperarm_r'), 0.6);
    seg('neck', /^neck/, P('neck_01'), P('head'), at('neck_01'), at('head'), 0.6);
    for (const s of ['l', 'r'] as const) {
      const from = this.rig.length;
      seg('thigh', new RegExp(`^thigh.*_${s}$`), P(`thigh_${s}`), P(`calf_${s}`), at(`thigh_${s}`), at(`calf_${s}`), 0.7);
      seg('shin', new RegExp(`^calf.*_${s}$`), P(`calf_${s}`), P(`foot_${s}`), at(`calf_${s}`), at(`foot_${s}`), 0.72);
      seg('foot', new RegExp(`^(foot|ball)_${s}$`), P(`foot_${s}`), P(`ball_${s}`), at(`foot_${s}`), at(`ball_${s}`) >= 0 ? at(`ball_${s}`) : at(`foot_${s}`), 0.5);
      seg('upperarm', new RegExp(`^upperarm.*_${s}$`), P(`upperarm_${s}`), P(`lowerarm_${s}`), at(`upperarm_${s}`), at(`lowerarm_${s}`), 0.6);
      seg('forearm', new RegExp(`^lowerarm.*_${s}$`), P(`lowerarm_${s}`), P(`hand_${s}`), at(`lowerarm_${s}`), at(`hand_${s}`), 0.6);
      const knuckle = at(`middle_01_${s}`);
      if (knuckle >= 0) seg('hand', new RegExp(`^(hand|middle_01|ring_01|index_01)_${s}$`), P(`hand_${s}`), P(`middle_01_${s}`), at(`hand_${s}`), knuckle, 0.35);
      const tip = at(`middle_03_${s}`);
      if (knuckle >= 0 && tip >= 0) seg('fingers', new RegExp(`^(middle|index|ring)_0[23]_${s}$`), P(`middle_01_${s}`), P(`middle_03_${s}`), knuckle, tip, 0.5);
      for (const c of this.rig.slice(from)) c.side = s;
      for (const bone of [`foot_${s}`, `ball_${s}`]) {
        const pts = byBone(new RegExp(`^${bone}$`));
        if (!pts.length) continue;
        const low = pts.reduce((x, y) => (y.y < x.y ? y : x));
        // The ball and the tip of the toes; under the heel and its back edge.
        const ahead = bone.startsWith('ball') ? 1 : -1;
        for (const p of [low, pts.reduce((x, y) => (y.z * ahead - y.y > x.z * ahead - x.y ? y : x))]) {
          this.soles.push({ side: s, bone: at(bone), local: p.clone().applyMatrix4(new Matrix4().copy(skeleton.boneInverses[at(bone)]!).multiply(bindFrame)), at: new Vector3() });
        }
      }
    }
    if (this.headBone >= 0) {
      const below = new Set<number>();
      skeleton.bones.forEach((b, i) => {
        for (let o: Object3D | null = b; o; o = o.parent) if (o.name === 'head') below.add(i);
      });
      const tris: number[] = [];
      const collect = (meshes: readonly SkinnedMesh[]): void => {
        for (const m of meshes) {
          const pos = m.geometry.getAttribute('position');
          const si = m.geometry.getAttribute('skinIndex');
          const sw = m.geometry.getAttribute('skinWeight');
          const ix = m.geometry.getIndex();
          const on = new Uint8Array(pos.count);
          for (let i = 0; i < pos.count; i++) {
            let w = 0;
            for (let k = 0; k < 4; k++) if (below.has(si.getComponent(i, k))) w += sw.getComponent(i, k);
            on[i] = w > 0.5 ? 1 : 0;
          }
          const n = ix ? ix.count : pos.count;
          for (let i = 0; i < n; i += 3) {
            const t = [0, 1, 2].map((k) => (ix ? ix.getX(i + k) : i + k));
            if (!t.every((v) => on[v])) continue;
            for (const v of t) {
              tmpV.fromBufferAttribute(pos, v).applyMatrix4(m.bindMatrix).applyMatrix4(toChar);
              tris.push(tmpV.x, tmpV.y, tmpV.z);
            }
          }
        }
      };
      collect(skin);
      collect(eyes);
      const hair: number[] = [];
      for (const m of cards) {
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          tmpV.fromBufferAttribute(pos, i).applyMatrix4(m.bindMatrix).applyMatrix4(toChar);
          hair.push(tmpV.x, tmpV.y, tmpV.z);
        }
      }
      if (tris.length) {
        const lo = new Vector3(9, 9, 9);
        const hi = new Vector3(-9, -9, -9);
        for (let i = 0; i < tris.length; i += 3) {
          tmpV.set(tris[i]!, tris[i + 1]!, tris[i + 2]!);
          lo.min(tmpV);
          hi.max(tmpV);
        }
        // The middle of the skull: half way back, a little over half its height.
        const centre = new Vector3((lo.x + hi.x) / 2, lo.y + (hi.y - lo.y) * 0.55, lo.z + (hi.z - lo.z) * 0.48);
        this.headBind.copy(toChar).multiply(tmpM.copy(skeleton.boneInverses[this.headBone]!).invert());
        const radii = headRadii(new Float32Array(tris), wantHead ? new Float32Array(hair) : new Float32Array(0), centre);
        this.head = { centre, radii, texture: headTexture(radii) };
        const face = headRadius(radii, 0, 0, 1);
        const crown = headRadius(radii, 0, 1, 0);
        const inv = new Matrix4().copy(skeleton.boneInverses[this.headBone]!).multiply(bindFrame);
        // The skull for the furniture: a short capsule from the jaw's hinge to the crown.
        const r = Math.min(face, crown) * 0.92;
        this.rig.push({
          part: 'head', bone: this.headBone, boneB: this.headBone, ra: r * 0.95, rb: r,
          a: new Vector3(centre.x, centre.y - r * 0.35, centre.z).applyMatrix4(inv), b: new Vector3(centre.x, centre.y + (crown - r), centre.z).applyMatrix4(inv),
        });
      }
    }
    for (const c of this.rig) this.capsules.push({ part: c.part, ...(c.side ? { side: c.side } : {}), a: new Vector3(), b: new Vector3(), ra: c.ra, rb: c.rb });
  }

  /** The capsules where the body is now (call after its bones' world matrices are up to date). */
  update(): void {
    this.rig.forEach((c, i) => {
      const out = this.capsules[i]!;
      out.a.copy(c.a).applyMatrix4(this.skeleton.bones[c.bone]!.matrixWorld);
      out.b.copy(c.b).applyMatrix4(this.skeleton.bones[c.boneB]!.matrixWorld);
    });
    for (const s of this.soles) s.at.copy(s.local).applyMatrix4(this.skeleton.bones[s.bone]!.matrixWorld);
  }

  /** World to head space (the outline's). */
  headMatrix(out: Matrix4): Matrix4 {
    return out.copy(this.headBind).multiply(tmpM.copy(this.skeleton.bones[this.headBone]!.matrixWorld).invert());
  }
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

/** The dents of everybody who is low (sitting, lying, kneeling) into the soft furniture. */
export function dentFurniture(bodies: readonly Body[]): void {
  let n = 0;
  for (const b of bodies) {
    if (!b.contact) continue;
    b.contact.update();
    if (middleOf(b.contact).y > 1.02) continue;
    for (const c of b.contact.capsules) {
      if (n >= DENT_CAPS) break;
      if (c.part === 'fingers') continue;
      DENTS.dentA.value[n]!.set(c.a.x, c.a.y, c.a.z, c.ra);
      DENTS.dentB.value[n]!.set(c.b.x, c.b.y, c.b.z, c.rb);
      n++;
    }
  }
  DENTS.dentN.value = n;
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

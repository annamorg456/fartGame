// A character's contact geometry (engine/press.ts, engine/limbNet.ts): capsules along its bones, the soles of its feet and
// its head's outline, measured on the baked body in the bind pose and moved with the pose. No React.
import { Matrix4, type Object3D, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import { headRadii, headRadius, headTexture, type HeadMap } from './headMap.ts';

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

/** Limbs whose flesh lies off the bone (a calf, a thigh): their capsule runs through the flesh's middle. */
const FLESHY: ReadonlySet<Capsule['part']> = new Set<Capsule['part']>(['thigh', 'shin', 'upperarm', 'forearm']);

/** A limb's line through the middle of its flesh: the bone's, moved at each half by how far off it the skin's middle is. */
export function fleshAxis(pts: readonly Vector3[], a: Vector3, b: Vector3): [Vector3, Vector3] {
  const ab = b.clone().sub(a);
  const len2 = ab.lengthSq() || 1e-6;
  const off = [new Vector3(), new Vector3()];
  const n = [0, 0];
  for (const p of pts) {
    const d = p.clone().sub(a);
    const h = d.dot(ab) / len2;
    if (h < 0.05 || h > 0.95) continue;
    const k = h < 0.5 ? 0 : 1;
    off[k]!.add(d.addScaledVector(ab, -h));
    n[k]!++;
  }
  return [a.clone().add(off[0]!.multiplyScalar(1 / Math.max(1, n[0]!))), b.clone().add(off[1]!.multiplyScalar(1 / Math.max(1, n[1]!)))];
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
  /** The fronts of the knees (over and under the cap): where a kneel touches the floor. */
  readonly knees: Array<{ side: 'l' | 'r'; bone: number; local: Vector3; at: Vector3 }> = [];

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
    const seg = (part: Capsule['part'], re: RegExp, boneEnd: Vector3, boneTip: Vector3, boneA: number, boneB: number, q = 0.8, grow = 0): void => {
      const pts = byBone(re);
      if (!pts.length || boneA < 0) return;
      const [a, b] = FLESHY.has(part) ? fleshAxis(pts, boneEnd, boneTip) : [boneEnd, boneTip];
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
      seg('shin', new RegExp(`^calf.*_${s}$`), P(`calf_${s}`), P(`foot_${s}`), at(`calf_${s}`), at(`foot_${s}`), 0.88);
      seg('foot', new RegExp(`^(foot|ball)_${s}$`), P(`foot_${s}`), P(`ball_${s}`), at(`foot_${s}`), at(`ball_${s}`) >= 0 ? at(`ball_${s}`) : at(`foot_${s}`), 0.5);
      seg('upperarm', new RegExp(`^upperarm.*_${s}$`), P(`upperarm_${s}`), P(`lowerarm_${s}`), at(`upperarm_${s}`), at(`lowerarm_${s}`), 0.6);
      seg('forearm', new RegExp(`^lowerarm.*_${s}$`), P(`lowerarm_${s}`), P(`hand_${s}`), at(`lowerarm_${s}`), at(`hand_${s}`), 0.6);
      const knuckle = at(`middle_01_${s}`);
      if (knuckle >= 0) seg('hand', new RegExp(`^(hand|middle_01|ring_01|index_01)_${s}$`), P(`hand_${s}`), P(`middle_01_${s}`), at(`hand_${s}`), knuckle, 0.35);
      const tip = at(`middle_03_${s}`);
      if (knuckle >= 0 && tip >= 0) seg('fingers', new RegExp(`^(middle|index|ring)_0[23]_${s}$`), P(`middle_01_${s}`), P(`middle_03_${s}`), knuckle, tip, 0.5);
      for (const c of this.rig.slice(from)) c.side = s;
      const knee = P(`calf_${s}`).y;
      for (const bone of [`calf_${s}`, `thigh_${s}`]) {
        const pts = byBone(new RegExp(`^${bone.replace(`_${s}`, '')}.*_${s}$`)).filter((p) => Math.abs(p.y - knee) < 0.06);
        if (!pts.length) continue;
        const front = pts.reduce((p, q) => (q.z > p.z ? q : p));
        this.knees.push({ side: s, bone: at(bone), local: front.clone().applyMatrix4(new Matrix4().copy(skeleton.boneInverses[at(bone)]!).multiply(bindFrame)), at: new Vector3() });
      }
      for (const bone of [`foot_${s}`, `ball_${s}`]) {
        const pts = byBone(new RegExp(`^${bone}$`));
        if (!pts.length) continue;
        // The lowest of it in five ways (flat, on the toes, on the heel, on either edge).
        const under = [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0]].map(([x, z]) => pts.reduce((p, q) => (q.x * x! + q.z * z! - q.y > p.x * x! + p.z * z! - p.y ? q : p)));
        for (const p of new Set(under)) {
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
    for (const s of [...this.soles, ...this.knees]) s.at.copy(s.local).applyMatrix4(this.skeleton.bones[s.bone]!.matrixWorld);
  }

  /** World to head space (the outline's). */
  headMatrix(out: Matrix4): Matrix4 {
    return out.copy(this.headBind).multiply(tmpM.copy(this.skeleton.bones[this.headBone]!.matrixWorld).invert());
  }
}

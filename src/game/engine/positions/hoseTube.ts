// The gas mask's hose on the lean runtime (E2B; positions/gasMask.ts): a tube from the mask's port to the hose end on
// her hips, rebuilt in place every frame (no new buffers): a cubic curve leaving each connector along its direction,
// sagging with the hose's slack (its length over the distance between the ends), and the gas of each fart as a bulge
// running up it from her end to the mask over the transit time. A skinned mesh on one bone at the origin with the
// characters' cloth program (no new GPU program). The curve and the bulge are pure functions (tested). No React.
import { Bone, BufferAttribute, BufferGeometry, Color, Matrix4, type ShaderMaterial, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { charMaterial } from '../materials.ts';

/** Rings along the hose, points round it, its radius (m). */
const RINGS = 32;
const SIDES = 8;
const RADIUS = 0.016;
/** The bulge's half width along the hose (share of its length) and its life after arriving. */
const BULGE = 0.07;
/** The hose's tint (a pale grey-green rubber: the studio's see-through hose drawn opaque). */
const HOSE = new Color(0.62, 0.68, 0.64);

/** A point of the cubic curve at u (0 at `a`, 1 at `d`). */
export function bezier(a: Vector3, b: Vector3, c: Vector3, d: Vector3, u: number, out: Vector3): Vector3 {
  const v = 1 - u;
  return out.set(0, 0, 0).addScaledVector(a, v * v * v).addScaledVector(b, 3 * v * v * u).addScaledVector(c, 3 * v * u * u).addScaledVector(d, u * u * u);
}

/** The curve's control points: out of each connector along its direction, both lowered by the slack's sag. */
export function hoseControls(from: Vector3, fromDir: Vector3, to: Vector3, toDir: Vector3, length: number): [Vector3, Vector3, Vector3, Vector3] {
  const dist = from.distanceTo(to);
  const reach = Math.min(0.35, Math.max(0.05, dist * 0.4));
  const sag = Math.max(0, length - dist) * 0.45;
  const b = from.clone().addScaledVector(fromDir, reach);
  const c = to.clone().addScaledVector(toDir, reach);
  b.y -= sag;
  c.y -= sag;
  return [from.clone(), b, c, to.clone()];
}

/** The radius factor at u (0 the mask, 1 her end) with gas pulses at their places (each 1 at her end, 0 at the mask). */
export function bulgeAt(u: number, pulses: ReadonlyArray<{ at: number; strength: number }>): number {
  let f = 1;
  for (const p of pulses) {
    const d = (u - p.at) / BULGE;
    f += (p.strength - 1) * Math.exp(-d * d);
  }
  return f;
}

export class HoseTube {
  readonly mesh: SkinnedMesh;
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly pulses: Array<{ age: number; life: number; strength: number }> = [];
  private readonly pts = Array.from({ length: RINGS + 1 }, () => new Vector3());

  constructor(private readonly length: number) {
    const n = (RINGS + 1) * SIDES;
    this.pos = new Float32Array(n * 3);
    this.nrm = new Float32Array(n * 3);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2));
    const idx = new Uint16Array(n * 4);
    const wts = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) wts[i * 4] = 1;
    g.setAttribute('skinIndex', new BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new BufferAttribute(wts, 4));
    const index: number[] = [];
    for (let r = 0; r < RINGS; r++) {
      for (let k = 0; k < SIDES; k++) {
        const a = r * SIDES + k;
        const b = r * SIDES + ((k + 1) % SIDES);
        index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    }
    g.setIndex(index);
    const bone = new Bone();
    this.mesh = new SkinnedMesh(g, charMaterial('cloth', null, { tint: HOSE }));
    this.mesh.add(bone);
    this.mesh.name = 'gas-mask-hose';
    this.mesh.frustumCulled = false;
    this.mesh.bind(new Skeleton([bone], [new Matrix4()]), new Matrix4());
  }

  /** Gas into the hose at her end: it reaches the mask after `transit` seconds. */
  pulse(transit: number, strength: number): void {
    this.pulses.push({ age: 0, life: transit, strength });
  }

  update(from: Vector3, fromDir: Vector3, to: Vector3, toDir: Vector3, dt: number): void {
    for (const p of this.pulses) p.age += dt;
    while (this.pulses.length && this.pulses[0]!.age > this.pulses[0]!.life + 0.3) this.pulses.shift();
    const live = this.pulses.map((p) => ({ at: Math.max(0, 1 - p.age / p.life), strength: p.strength }));
    const [a, b, c, d] = hoseControls(from, fromDir, to, toDir, this.length);
    for (let r = 0; r <= RINGS; r++) bezier(a, b, c, d, r / RINGS, this.pts[r]!);
    // A frame carried along the curve (parallel transport) so the rings do not twist.
    const t = new Vector3();
    const nrm = new Vector3();
    const bin = new Vector3();
    t.subVectors(this.pts[1]!, this.pts[0]!).normalize();
    nrm.set(0, 1, 0);
    if (Math.abs(t.dot(nrm)) > 0.9) nrm.set(1, 0, 0);
    nrm.sub(t.clone().multiplyScalar(t.dot(nrm))).normalize();
    const tmp = new Vector3();
    for (let r = 0; r <= RINGS; r++) {
      const prev = this.pts[Math.max(0, r - 1)]!;
      const next = this.pts[Math.min(RINGS, r + 1)]!;
      const tn = tmp.subVectors(next, prev).normalize();
      // Carry the normal onto the new tangent.
      nrm.sub(tn.clone().multiplyScalar(tn.dot(nrm))).normalize();
      bin.crossVectors(tn, nrm).normalize();
      const radius = RADIUS * bulgeAt(r / RINGS, live);
      const c0 = this.pts[r]!;
      for (let k = 0; k < SIDES; k++) {
        const ang = (k / SIDES) * Math.PI * 2;
        const cx = Math.cos(ang);
        const sy = Math.sin(ang);
        const nx = nrm.x * cx + bin.x * sy;
        const ny = nrm.y * cx + bin.y * sy;
        const nz = nrm.z * cx + bin.z * sy;
        const i = (r * SIDES + k) * 3;
        this.pos[i] = c0.x + nx * radius;
        this.pos[i + 1] = c0.y + ny * radius;
        this.pos[i + 2] = c0.z + nz * radius;
        this.nrm[i] = nx;
        this.nrm[i + 1] = ny;
        this.nrm[i + 2] = nz;
      }
    }
    const g = this.mesh.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('normal').needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
    this.mesh.skeleton.dispose();
  }
}

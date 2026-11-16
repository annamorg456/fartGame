// The gas mask's hose as a mesh (SPEC §23.8, P7): a corrugated tube swept along the hose polyline (hose.ts), rebuilt
// each frame on the CPU: a Catmull-Rom curve sampled every few millimetres, ridged rings (every third ring narrower),
// and bulges where gas puffs travel through it (tinted with the gas color on the see-through option). three.js only.
// §49.4: the leash's ropes reuse it through constructor options (radius, ridges, ring step, sides, name, roughness); the
// defaults are the hose's own values, so the gas mask hose builds exactly as before.
import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, DynamicDrawUsage, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import type { Vec3 } from '../../interaction/pranks/gasMask/model.ts';

/** Tube radius (m) and its ridges. */
export const HOSE_RADIUS = 0.0155;
const RIDGE = 0.86;
const RING_STEP = 0.006;
const SIDES = 10;
const MAX_RINGS = 600;
/** Bulge size (× radius) and length (m). */
const BULGE = 0.75;
const BULGE_WIDTH = 0.05;

/** Tube look and density; every field defaults to the gas mask hose's value. */
export interface HoseMeshOptions {
  radius?: number;
  /** Every third ring's radius factor (1 = a smooth rope). */
  ridge?: number;
  /** Ring spacing along the tube (m). */
  ringStep?: number;
  sides?: number;
  name?: string;
  /** Opaque roughness. */
  roughness?: number;
}

export interface HosePuff {
  /** Arc fraction from the port (0) to the free end (1). */
  s: number;
  strength: number;
  color: Color;
}

const tmp = new Vector3();

export class HoseMesh {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly material: MeshStandardMaterial;
  private rings = 0;
  private readonly white = new Color(1, 1, 1);
  private readonly col = new Color();
  private readonly radius: number;
  private readonly ridge: number;
  private readonly ringStep: number;
  private readonly sides: number;
  private readonly roughness: number;

  constructor(options: HoseMeshOptions = {}) {
    this.radius = options.radius ?? HOSE_RADIUS;
    this.ridge = options.ridge ?? RIDGE;
    this.ringStep = options.ringStep ?? RING_STEP;
    this.sides = options.sides ?? SIDES;
    this.roughness = options.roughness ?? 0.62;
    this.material = new MeshStandardMaterial({ color: '#2f3a2c', roughness: this.roughness, metalness: 0, vertexColors: true });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = options.name ?? 'gas-mask-hose';
    this.mesh.userData.noPick = true;
  }

  private allocate(rings: number): void {
    if (rings <= this.rings && this.rings > 0) return;
    this.rings = Math.min(MAX_RINGS, Math.max(rings, 16));
    const sides = this.sides;
    const n = this.rings * sides;
    const position = new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    const color = new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('position', position);
    this.geometry.setAttribute('color', color);
    this.geometry.deleteAttribute('normal');
    const index: number[] = [];
    for (let r = 0; r + 1 < this.rings; r++) {
      for (let k = 0; k < sides; k++) {
        const a = r * sides + k;
        const b = r * sides + ((k + 1) % sides);
        const c = a + sides;
        const d = b + sides;
        index.push(a, c, b, b, c, d);
      }
    }
    this.geometry.setIndex(index);
  }

  /** The look: rubber color, or a see-through hose. */
  setLook(color: string, translucent: boolean): void {
    if (translucent) {
      this.material.color.set('#d9e2da');
      this.material.transparent = true;
      this.material.opacity = 0.42;
      this.material.depthWrite = false;
      this.material.roughness = 0.25;
    } else {
      this.material.color.set(color);
      this.material.transparent = false;
      this.material.opacity = 1;
      this.material.depthWrite = true;
      this.material.roughness = this.roughness;
    }
    this.mesh.castShadow = !translucent;
  }

  /** Rebuilds the tube along `points` (port → free end). */
  update(points: readonly Vec3[], puffs: readonly HosePuff[], tintPuffs: boolean): void {
    if (points.length < 2) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(p[0], p[1], p[2])), false, 'centripetal');
    const length = Math.max(0.01, curve.getLength());
    const sides = this.sides;
    const count = Math.min(MAX_RINGS, Math.max(16, Math.ceil(length / this.ringStep) + 1));
    this.allocate(count);
    const frames = curve.computeFrenetFrames(count - 1, false);
    const pos = this.geometry.getAttribute('position') as BufferAttribute;
    const col = this.geometry.getAttribute('color') as BufferAttribute;
    for (let r = 0; r < this.rings; r++) {
      const ring = Math.min(r, count - 1);
      const u = ring / (count - 1);
      const center = curve.getPointAt(u, tmp);
      const meters = u * length;
      let bulge = 0;
      let tint = 0;
      this.col.copy(this.white);
      for (const puff of puffs) {
        const d = (meters - puff.s * length) / BULGE_WIDTH;
        const w = puff.strength * Math.exp(-d * d);
        if (w < 1e-3) continue;
        bulge += w;
        if (tintPuffs && w > tint) {
          tint = w;
          this.col.copy(this.white).lerp(puff.color, Math.min(1, w));
        }
      }
      const radius = this.radius * (ring % 3 === 0 ? this.ridge : 1) * (1 + BULGE * Math.min(1.5, bulge));
      const n = frames.normals[ring] as Vector3;
      const b = frames.binormals[ring] as Vector3;
      const cx = center.x;
      const cy = center.y;
      const cz = center.z;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const c = Math.cos(a) * radius;
        const s = Math.sin(a) * radius;
        const i = r * sides + k;
        pos.setXYZ(i, cx + n.x * c + b.x * s, cy + n.y * c + b.y * s, cz + n.z * c + b.z * s);
        col.setXYZ(i, this.col.r, this.col.g, this.col.b);
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    this.geometry.setDrawRange(0, (count - 1) * sides * 6);
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

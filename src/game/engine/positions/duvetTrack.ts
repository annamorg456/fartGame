// The duvet as it moves over a scene's bodies (he crawls about under it at bedtime: engine/bedScene.ts): the cloth baked
// several times a second (tools/gamePack/duvetBake.ts bakeDuvetTrack), blended between its frames by the scene's clock and
// written to the mesh with fresh normals, drawn with the duvet's own cloth program (duvet.ts). The bedroom's own duvet is
// hidden meanwhile. No React.
import {
  Bone, BufferAttribute, type Color, type DataTexture, DynamicDrawUsage, Group, type Mesh, type Object3D, type ShaderMaterial, Skeleton, type SkinnedMesh,
} from 'three';
import { loadGlb } from '../assets.ts';
import { charMaterial } from '../materials.ts';
import type { LeanWorld } from '../world.ts';
import { coverBed, DUVET_COLOR, OVER, plainName, roomDuvet, shadeOf, skinned } from './duvet.ts';

export interface DuvetTrackMeta {
  glb: string;
  grid: [number, number];
  frames: number;
  fps: number;
  /** The numbers' unit (m) and origin (house space). */
  unit: number;
  origin: [number, number, number];
  hemShade: number;
}

/** The two frames a time lies between and how far. */
export function frameAt(t: number, fps: number, frames: number): { a: number; b: number; k: number } {
  const f = Math.max(0, Math.min(frames - 1, t * fps));
  const a = Math.min(frames - 1, Math.floor(f));
  return { a, b: Math.min(frames - 1, a + 1), k: f - a };
}

/** The normals of a cloth grid ((na + 1) rows of nw + 1 points): along × across. */
export function gridNormals(pos: Float32Array, out: Float32Array, na: number, nw: number): void {
  const row = nw + 1;
  for (let i = 0; i <= na; i++) {
    for (let j = 0; j <= nw; j++) {
      const v = (i * row + j) * 3;
      const a0 = (Math.max(0, i - 1) * row + j) * 3;
      const a1 = (Math.min(na, i + 1) * row + j) * 3;
      const w0 = (i * row + Math.max(0, j - 1)) * 3;
      const w1 = (i * row + Math.min(nw, j + 1)) * 3;
      const ax = pos[a1]! - pos[a0]!;
      const ay = pos[a1 + 1]! - pos[a0 + 1]!;
      const az = pos[a1 + 2]! - pos[a0 + 2]!;
      const wx = pos[w1]! - pos[w0]!;
      const wy = pos[w1 + 1]! - pos[w0 + 1]!;
      const wz = pos[w1 + 2]! - pos[w0 + 2]!;
      const x = ay * wz - az * wy;
      const y = az * wx - ax * wz;
      const z = ax * wy - ay * wx;
      const l = Math.hypot(x, y, z) || 1;
      out[v] = x / l;
      out[v + 1] = y / l;
      out[v + 2] = z / l;
    }
  }
}

interface Part {
  mesh: SkinnedMesh;
  pos: Float32Array;
  nrm: Float32Array | null;
  data: { getX(i: number): number; getY(i: number): number; getZ(i: number): number };
  points: number;
}

export class DuvetTrack {
  readonly group = new Group();
  private readonly parts: Part[] = [];
  private hidden: Mesh[] = [];
  private tex: DataTexture | null = null;
  private flip = 1;

  private constructor(private readonly world: LeanWorld, readonly meta: DuvetTrackMeta) {
    this.group.name = 'duvet-track';
  }

  static async show(world: LeanWorld, meta: DuvetTrackMeta): Promise<DuvetTrack> {
    const d = new DuvetTrack(world, meta);
    const [gltf, own] = await Promise.all([loadGlb(meta.glb), roomDuvet(world)]);
    const color = ((own[0]?.material as ShaderMaterial | undefined)?.uniforms?.color?.value as Color | undefined)?.clone() ?? DUVET_COLOR.clone();
    const named = new Map<string, Object3D>();
    gltf.scene.traverse((o) => {
      if (o !== gltf.scene) named.set(plainName(o), o);
    });
    const root = new Bone();
    d.group.add(root);
    d.group.updateMatrixWorld(true);
    const skeleton = new Skeleton([root]);
    const add = (name: string, track: string, hem: boolean): void => {
      const src = named.get(name) as Mesh | undefined;
      const data = (named.get(track) as Mesh | undefined)?.geometry.getAttribute('_track');
      if (!src || !data) throw new Error(`${meta.glb}: no ${name} or ${track}`);
      const points = src.geometry.getAttribute('position').count;
      const shade = hem ? null : shadeOf(src, meta.grid);
      if (shade) d.tex = shade.tex;
      const tint = hem ? color.clone().multiplyScalar(meta.hemShade) : color;
      const mesh = skinned(src, new Float32Array(points), charMaterial('cloth', shade?.tex ?? null, { tint, pull: OVER }), skeleton, shade?.uv ?? null);
      // One bone: every weight on it.
      (mesh.geometry.getAttribute('skinIndex').array as Uint16Array).fill(0);
      const pos = new Float32Array(points * 3);
      mesh.geometry.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage));
      const nrm = hem ? null : new Float32Array(points * 3);
      if (nrm) mesh.geometry.setAttribute('normal', new BufferAttribute(nrm, 3).setUsage(DynamicDrawUsage));
      d.group.add(mesh);
      d.parts.push({ mesh, pos, nrm, data, points });
    };
    add('duvet', 'track', false);
    add('duvet-hem', 'track-hem', true);
    d.hidden = own;
    coverBed(world, own, true);
    d.at(0);
    // The grid's own direction: its normals face up.
    const first = d.parts[0]!.nrm!;
    let up = 0;
    for (let i = 1; i < first.length; i += 3) up += first[i]!;
    if (up < 0) {
      d.flip = -1;
      d.at(0);
    }
    world.scene.add(d.group);
    return d;
  }

  /** The cloth at scene time `t`. */
  at(t: number): void {
    const { unit, origin, frames, fps, grid } = this.meta;
    const { a, b, k } = frameAt(t, fps, frames);
    for (const p of this.parts) {
      for (let v = 0; v < p.points; v++) {
        const i = v * frames + a;
        const j = v * frames + b;
        p.pos[v * 3] = origin[0] + unit * (p.data.getX(i) * (1 - k) + p.data.getX(j) * k);
        p.pos[v * 3 + 1] = origin[1] + unit * (p.data.getY(i) * (1 - k) + p.data.getY(j) * k);
        p.pos[v * 3 + 2] = origin[2] + unit * (p.data.getZ(i) * (1 - k) + p.data.getZ(j) * k);
      }
      p.mesh.geometry.getAttribute('position').needsUpdate = true;
      if (!p.nrm) continue;
      gridNormals(p.pos, p.nrm, grid[0], grid[1]);
      if (this.flip < 0) for (let i = 0; i < p.nrm.length; i++) p.nrm[i] = -p.nrm[i]!;
      p.mesh.geometry.getAttribute('normal').needsUpdate = true;
    }
  }

  remove(): void {
    this.world.scene.remove(this.group);
    coverBed(this.world, this.hidden, false);
    this.hidden = [];
    for (const p of this.parts) {
      p.mesh.geometry.dispose();
      (p.mesh.material as ShaderMaterial).dispose();
    }
    this.parts[0]?.mesh.skeleton.dispose();
    this.tex?.dispose();
  }
}

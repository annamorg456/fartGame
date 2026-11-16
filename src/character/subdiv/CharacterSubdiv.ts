// The smooth surfaces of one character (SMOOTH1, SPEC §5.9): the body, the drawn underlayer pieces and the worn
// garments share the character's level and blend, are driven by the same deformation (skeleton and morphs), and are
// rebuilt each frame from the deformed cage. Hair cards, eyes, teeth and tongue stay as they are. No React.
import type { Object3D, SkinnedMesh, WebGLRenderer } from 'three';
import type { BodyMask } from '../outfit/maskMaterial.ts';
import { MeshSubdiv, type SmoothPassOptions } from './deformPass.ts';
import type { Level } from './lod.ts';
import { subdivSource } from './subdivMesh.ts';

export class CharacterSubdiv {
  private readonly items = new Map<SkinnedMesh, MeshSubdiv>();
  private wanted: Level = 0;
  private morph = 1;
  /** PERF11: meshes of a staged swap (kept by sync() until unstaged; not drawn before they join the rig). */
  private readonly staged = new Set<SkinnedMesh>();

  constructor(private readonly body: SkinnedMesh, private readonly mask: BodyMask) {}

  /** The meshes to smooth now (added and removed as the outfit changes). */
  sync(meshes: readonly SkinnedMesh[]): void {
    const keep = new Set(meshes);
    for (const [mesh, item] of this.items) {
      if (keep.has(mesh) || this.staged.has(mesh)) continue;
      item.dispose();
      this.items.delete(mesh);
    }
    for (const mesh of meshes) this.add(mesh);
  }

  /**
   * PERF11 (SPEC §45.11): garments about to swap in get their smoothing now, at the current level, and return the
   * objects to compile ahead (the instanced view sits under the mesh, so compiling the mesh covers it). sync() keeps
   * them until `unstage`.
   */
  stage(meshes: readonly SkinnedMesh[]): Object3D[] {
    const out: Object3D[] = [];
    for (const mesh of meshes) {
      this.staged.add(mesh);
      out.push(...this.add(mesh).stageObjects());
    }
    return out;
  }

  unstage(meshes: readonly SkinnedMesh[]): void {
    for (const mesh of meshes) this.staged.delete(mesh);
  }

  private add(mesh: SkinnedMesh): MeshSubdiv {
    const existing = this.items.get(mesh);
    if (existing) return existing;
    const body = mesh === this.body;
    const item = new MeshSubdiv(mesh, subdivSource(mesh.geometry, body ? 'body' : 'garment'), { ownMaterial: body, mask: body ? this.mask : null });
    item.setLevel(this.wanted, this.morph);
    this.items.set(mesh, item);
    return item;
  }

  /** Level and blend for every smoothed mesh (meshes whose tables are still building stay coarser). */
  setLevel(level: Level, morph: number): void {
    this.wanted = level;
    this.morph = morph;
    for (const item of this.items.values()) item.setLevel(level, morph);
  }

  get level(): Level {
    return this.wanted;
  }

  /**
   * PERF10 (SPEC §45.10): drawn meshes below the requested level (tables still building: `waiting`; tables that
   * failed: `failed`). Renders wait for `waiting` to reach 0 and stop on `failed`.
   */
  shortfall(): { waiting: number; failed: number } {
    let waiting = 0;
    let failed = 0;
    if (this.wanted === 0) return { waiting, failed };
    for (const item of this.items.values()) {
      if (!drawn(item) || item.level >= this.wanted) continue;
      if (item.data.buildFailed) failed++;
      else waiting++;
    }
    return { waiting, failed };
  }

  /** Deform and stencil passes for the drawn meshes (once per frame, before the scene renders; PERF4: `passes`). */
  render(renderer: WebGLRenderer, passes?: Readonly<SmoothPassOptions>): void {
    if (this.wanted === 0) return;
    for (const item of this.items.values()) if (drawn(item)) item.render(renderer, passes);
  }

  /** Triangles of the drawn meshes at each level (budget) and at the shown levels. */
  cost(): [number, number, number] {
    const out: [number, number, number] = [0, 0, 0];
    for (const item of this.items.values()) {
      if (!drawn(item)) continue;
      for (let l = 0; l < 3; l++) out[l]! += item.data.triangles(Math.min(l, item.data.maxLevel));
    }
    return out;
  }

  /** Extra triangles drawn now compared with the cages. */
  get extraTriangles(): number {
    let extra = 0;
    for (const item of this.items.values()) if (drawn(item)) extra += item.triangles - item.data.triangles(0);
    return extra;
  }

  dispose(): void {
    for (const item of this.items.values()) item.dispose();
    this.items.clear();
    this.staged.clear();
  }
}

/** Shown and in the rig (a staged garment is neither drawn nor waited for until it swaps in). */
const drawn = (item: MeshSubdiv): boolean => item.source.visible && item.source.parent !== null;

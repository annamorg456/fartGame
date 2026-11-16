// One swappable skinned mesh on a character: the hair style or the beard (SPEC §4.5, §5.6). Loading is async; the
// previous mesh stays until the new one is ready, so a character is never bald for a frame. Stale loads (the user
// clicked another style meanwhile) are dropped. B8: hair styles carry hat masks (`_hatmask`); with `hideBits` the
// slot culls the hair a worn hat covers (SPEC §6.2 rule 7).
import { type MeshStandardMaterial, type Object3D, SkinnedMesh, type Skeleton } from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { loadGlb } from '../../assets/glbCache.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { Sex } from '../body/params.ts';
import { cutoutMaterial } from '../materials/cutout.ts';
import { type CardUniforms, patchCardTint } from '../materials/tint.ts';
import { bindGarmentToSkeleton } from '../outfit/bindGarment.ts';
import { HAT_ATTRIBUTE, hasPairMasks, pairMaskedGeometry, patchPairCull } from '../outfit/pairMasks.ts';

export interface HairSlotHost {
  source: BodyAssetSource;
  sex: Sex;
  skeleton: Skeleton;
  parent: Object3D;
  uniforms: CardUniforms;
  /** Bits of the worn hats (hair only): triangles with these bits in their hat mask are culled. */
  hideBits?: { value: number };
  /** Called with the new mesh (and its manifest id) before it becomes visible (morph influences, shadows, tags). */
  prepare(mesh: SkinnedMesh, id: string): void;
  /** Called after a swap (stats, re-render). */
  changed(): void;
  /** PERF11 (SPEC §45.11): packs and compiles the prepared mesh before it swaps in (the old style stays meanwhile). */
  stage?(mesh: SkinnedMesh): Promise<void>;
}

export class HairSlot {
  private current: { id: string; mesh: SkinnedMesh; material: MeshStandardMaterial } | null = null;
  private wanted: string | null = null;
  private request = 0;

  constructor(private readonly host: HairSlotHost) {}

  get mesh(): SkinnedMesh | null {
    return this.current?.mesh ?? null;
  }

  get id(): string | null {
    return this.current?.id ?? null;
  }

  /** Shows the style `id` (manifest id) or nothing. Resolves when the swap is done (or superseded). */
  async set(id: string | null): Promise<void> {
    if (id === this.wanted) return;
    this.wanted = id;
    const request = ++this.request;
    if (id === null) {
      this.swap(null);
      return;
    }
    const entry = this.host.source.get(id);
    if (!entry?.files[this.host.sex]) {
      console.warn(`Hair "${id}" is not installed for ${this.host.sex} (run the hair pipeline stage)`);
      if (request === this.request) this.swap(null);
      return;
    }
    try {
      const gltf = await loadGlb(this.host.source.url(entry, this.host.sex), { kind: 'hair', id });
      if (request !== this.request) return;
      let found: SkinnedMesh | null = null;
      cloneSkinned(gltf.scene).traverse((node) => {
        if (!found && node instanceof SkinnedMesh) found = node;
      });
      const mesh = found as SkinnedMesh | null;
      if (!mesh) throw new Error(`Hair GLB ${id} has no skinned mesh`);
      if (this.host.hideBits) mesh.geometry = pairMaskedGeometry(mesh.geometry, HAT_ATTRIBUTE);
      bindGarmentToSkeleton(mesh, this.host.skeleton);
      const material = cutoutMaterial(mesh.material as MeshStandardMaterial);
      patchCardTint(material, this.host.uniforms, true);
      if (this.host.hideBits && hasPairMasks(mesh.geometry)) patchPairCull(material, this.host.hideBits);
      mesh.material = material;
      this.host.prepare(mesh, id);
      if (this.host.stage) await this.host.stage(mesh);
      if (request !== this.request) {
        material.dispose();
        return;
      }
      this.swap({ id, mesh, material });
    } catch (error: unknown) {
      console.warn(`Could not load hair ${id}`, error);
      if (request === this.request) this.wanted = this.current?.id ?? null;
    }
  }

  dispose(): void {
    this.request++;
    this.swap(null);
  }

  private swap(next: { id: string; mesh: SkinnedMesh; material: MeshStandardMaterial } | null): void {
    const previous = this.current;
    this.current = next;
    if (next) this.host.parent.add(next.mesh);
    if (previous) {
      previous.mesh.removeFromParent();
      previous.material.dispose();
    }
    this.host.changed();
  }
}

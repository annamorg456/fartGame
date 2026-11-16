// The worn garments of one character (SPEC §4.5, §5.7 applyOutfit). Loading is lazy and async: the garments that are
// not loaded yet are fetched together, and the whole outfit swaps in one step once they are all ready, so a character
// never flashes to underlayer-only in between. Stale loads (the outfit changed meanwhile) are dropped. Geometry comes
// from the GLB cache (shared by every character; inner garments use the shared pair-mask split, B8). Materials come
// from the look of each item (B8, SPEC §6.5) and are shared by every character with the same look.
import { type Material, type Object3D, SkinnedMesh, type Skeleton } from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { isGlbLoaded, loadGlb } from '../../assets/glbCache.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { Sex } from '../body/params.ts';
import { fabricAttributesOf, type WeaveLoader } from '../materials/fabricDetail.ts';
import { acquireGarmentMaterial, type ImageLoader, type PatternLoader, releaseGarmentMaterial } from '../materials/garmentMaterial.ts';
import { type GarmentLook, resolveLook } from '../materials/garmentLook.ts';
import { subdivSource } from '../subdiv/subdivMesh.ts';
import { bindGarmentToSkeleton } from './bindGarment.ts';
import type { OverlapMap } from './outfitContacts.ts';
import { hasPairMasks, PAIR_ATTRIBUTE, pairMaskedGeometry } from './pairMasks.ts';

export interface OutfitHost {
  source: BodyAssetSource;
  sex: Sex;
  skeleton: Skeleton;
  parent: Object3D;
  patterns: PatternLoader;
  /** CLOTH1: weave maps per fabric. */
  weaves?: WeaveLoader;
  /** SWIM1: imported images of the open document. */
  images?: ImageLoader;
  /** Called with a new garment mesh before it becomes visible (morph influences, shadows, tags). */
  prepare(mesh: SkinnedMesh): void;
  /** QR9: per-geometry shading attributes that SMOOTH1's levels must carry (before the levels are built). */
  annotate?(mesh: SkinnedMesh, id: string): void;
  /** Called after every swap with the garments now worn (mask, underlayer, footwear lift, looks). */
  commit(worn: readonly string[]): void;
  /** Garments whose files are still downloading (spinners in the Clothes tab); empty when done. */
  pending(ids: readonly string[]): void;
  /**
   * PERF11 (SPEC §45.11): prepares the new garments of the outfit `ids` before they swap in (final looks, smoothing,
   * packed morphs, compiled programs); the old outfit stays on screen meanwhile.
   */
  stage?(meshes: readonly SkinnedMesh[], ids: readonly string[]): Promise<void>;
}

interface GarmentData {
  source: Material;
  fileKey: string;
  acquired: Material | null;
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
// Per-mesh garment data (a WeakMap, not userData: userData is JSON-copied by Object3D.clone).
const garmentData = new WeakMap<SkinnedMesh, GarmentData>();
const dataOf = (mesh: SkinnedMesh): GarmentData => garmentData.get(mesh) ?? { source: mesh.material as Material, fileKey: mesh.name, acquired: null };

export class OutfitSlots {
  private worn = new Map<string, SkinnedMesh>();
  private wanted: readonly string[] = [];
  private request = 0;

  constructor(private readonly host: OutfitHost) {}

  /** Asset ids of the garments on the character now. */
  get ids(): string[] {
    return [...this.worn.keys()];
  }

  get meshes(): SkinnedMesh[] {
    return [...this.worn.values()];
  }

  /** Shows exactly the garments `ids` (manifest ids). Resolves when the swap is done (or superseded). */
  async set(ids: readonly string[]): Promise<void> {
    if (sameList(ids, this.wanted)) return;
    this.wanted = [...ids];
    const request = ++this.request;
    const missing = ids.filter((id) => !this.worn.has(id));
    this.host.pending(missing.filter((id) => !this.loaded(id)));
    const loaded = await Promise.all(missing.map((id) => this.load(id)));
    const fresh = loaded.filter((mesh): mesh is SkinnedMesh => mesh !== null);
    if (request === this.request && fresh.length > 0 && this.host.stage) await this.host.stage(fresh, ids);
    if (request !== this.request) {
      for (const mesh of fresh) this.release(mesh);
      return;
    }
    this.host.pending([]);
    const next = new Map<string, SkinnedMesh>();
    for (const id of ids) {
      const mesh = this.worn.get(id) ?? loaded[missing.indexOf(id)] ?? null;
      if (mesh) next.set(id, mesh);
    }
    for (const [id, mesh] of this.worn) {
      if (next.has(id)) continue;
      mesh.removeFromParent();
      this.release(mesh);
    }
    for (const [id, mesh] of next) if (!this.worn.has(id)) this.host.parent.add(mesh);
    this.worn = next;
    this.host.commit([...next.keys()]);
  }

  /**
   * Gives every worn garment the material of its look (SPEC §6.5). Inner garments with pair masks cull what the worn
   * outer layers (`outerBits`) cover. Cheap when nothing changed (cached materials).
   */
  restyle(looks: ReadonlyMap<string, GarmentLook | undefined>, outerBits: number, overlaps?: ReadonlyMap<string, OverlapMap>): void {
    for (const [id, mesh] of this.worn) this.style(id, mesh, looks, outerBits, overlaps?.get(id));
  }

  /** PERF11: the look material of a garment that is not worn yet (a staged swap compiles it ahead). */
  styleStaged(meshes: readonly SkinnedMesh[], looks: ReadonlyMap<string, GarmentLook | undefined>, outerBits: number): void {
    for (const mesh of meshes) this.style(mesh.name, mesh, looks, outerBits);
  }

  private style(id: string, mesh: SkinnedMesh, looks: ReadonlyMap<string, GarmentLook | undefined>, outerBits: number, overlap?: OverlapMap): void {
    const slot = this.host.source.get(id)?.slot;
    if (!slot) return;
    const data = dataOf(mesh);
    const look = resolveLook(looks.get(id), { color: slot.color, fabric: slot.fabric, pattern: slot.pattern });
    const material = acquireGarmentMaterial(data.source, data.fileKey, look, {
      uvDensity: slot.uvDensity?.[this.host.sex], hideBits: hasPairMasks(mesh.geometry) ? outerBits : 0, patterns: this.host.patterns,
      weaves: this.host.weaves, images: this.host.images, printCenter: slot.swim?.printCenter?.[this.host.sex],
      attributes: { ...fabricAttributesOf(mesh.geometry), zone: mesh.geometry.getAttribute('_zone') !== undefined }, overlap,
    });
    if (data.acquired) releaseGarmentMaterial(data.acquired);
    data.acquired = material;
    mesh.material = material;
  }

  dispose(): void {
    this.request++;
    for (const mesh of this.worn.values()) {
      mesh.removeFromParent();
      this.release(mesh);
    }
    this.worn.clear();
  }

  private release(mesh: SkinnedMesh): void {
    const data = dataOf(mesh);
    if (data.acquired) releaseGarmentMaterial(data.acquired);
    data.acquired = null;
    mesh.material = data.source;
  }

  private loaded(id: string): boolean {
    const entry = this.host.source.get(id);
    return !entry?.files[this.host.sex] || isGlbLoaded(this.host.source.url(entry, this.host.sex));
  }

  private async load(id: string): Promise<SkinnedMesh | null> {
    const entry = this.host.source.get(id);
    if (!entry?.files[this.host.sex] || !entry.slot) {
      console.warn(`Garment "${id}" is not installed for ${this.host.sex} (run the bodies pipeline stage)`);
      return null;
    }
    try {
      const url = this.host.source.url(entry, this.host.sex);
      const gltf = await loadGlb(url, { kind: 'garment', id });
      let found: SkinnedMesh | null = null;
      cloneSkinned(gltf.scene).traverse((node) => {
        if (!found && node instanceof SkinnedMesh) found = node;
      });
      const mesh = found as SkinnedMesh | null;
      if (!mesh) throw new Error(`Garment GLB ${id} has no skinned mesh`);
      // Inner garments (tops, full-body items) carry pair masks: use the shared per-triangle split (B8).
      mesh.geometry = pairMaskedGeometry(mesh.geometry, PAIR_ATTRIBUTE);
      // SMOOTH1: the fitted cage and level-1 tables before the garment first draws (shared by every character).
      mesh.geometry.name ||= `${this.host.sex}.${id}`;
      this.host.annotate?.(mesh, id);
      await subdivSource(mesh.geometry, 'garment').ready;
      bindGarmentToSkeleton(mesh, this.host.skeleton);
      const data: GarmentData = { source: mesh.material as Material, fileKey: url, acquired: null };
      garmentData.set(mesh, data);
      mesh.name = id;
      this.host.prepare(mesh);
      return mesh;
    } catch (error: unknown) {
      console.warn(`Could not load garment ${id}`, error);
      return null;
    }
  }
}

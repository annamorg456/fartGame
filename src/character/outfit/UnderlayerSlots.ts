// The underlayer pieces one character wears (SWIM2, SPEC §40.4, §6.2 rule 5). Only the chosen pieces exist on the
// character (one per region: the top for women, the bottom); unchosen styles are never cloned, drawn, smoothed or given
// soft-tissue work. A style change loads the new piece once per sex (underlayerPieces.ts), prepares it (FLESH1, look,
// SMOOTH1 staging) while the old piece stays on screen, then swaps in one step: no flash. Rule 5 is unchanged: every
// choice resolves to a piece (a missing or failed style falls back to the default), and the region logic and `bare`
// stay in outfitState.ts. Looks: no look keeps the piece's own material (GLB colour + CLOTH1 lycra weave, exactly as
// before); a look gets a shared garment material (garmentMaterial.ts) over the piece colour and matte lycra. No React.
import { DoubleSide, type Material, type Object3D, SkinnedMesh, type Skeleton } from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { UnderlayerParams } from '../../document/types.ts';
import type { Sex } from '../body/params.ts';
import { pieceMesh, type UnderlayerPieces } from '../body/underlayerPieces.ts';
import { fabricAttributesOf, type WeaveLoader } from '../materials/fabricDetail.ts';
import { resolveLook } from '../materials/garmentLook.ts';
import { acquireGarmentMaterial, type ImageLoader, type PatternLoader, releaseGarmentMaterial } from '../materials/garmentMaterial.ts';
import { patchUnderlayerFabric } from '../materials/underlayerFabric.ts';
import { bindGarmentToSkeleton } from './bindGarment.ts';
import type { UnderlayerPiece } from './underlayer.ts';
import { pieceLook, underlayerLookDefaults } from './underlayerLook.ts';
import { underlayerPieceIds } from './underlayerStyles.ts';

export interface UnderlayerHost {
  pieces: UnderlayerPieces;
  sex: Sex;
  skeleton: Skeleton;
  parent: Object3D;
  weaves: WeaveLoader;
  patterns: PatternLoader;
  images?: ImageLoader;
  /** A new piece joins the character (morph influences, shadows, tags, FLESH1 soft tissue). */
  prepare(mesh: SkinnedMesh): void;
  /** A piece left the character (or a stale load is dropped). */
  release(mesh: SkinnedMesh): void;
  /** A piece's material changed (FLESH1 patches the new one). */
  restyled(mesh: SkinnedMesh): void;
  /** PERF11: new pieces get their smoothing and compiled programs before they swap in. */
  stage?(meshes: readonly SkinnedMesh[]): Promise<void>;
  /** After a swap: visibility, body mask, triangles. */
  commit(): void;
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export class UnderlayerSlots {
  /** The worn pieces by id (top first). */
  readonly meshes = new Map<string, SkinnedMesh>();
  private value: UnderlayerParams | undefined;
  private wanted: string[] = [];
  private request = 0;
  private readonly sources = new WeakMap<SkinnedMesh, Material>();
  private readonly acquired = new Map<SkinnedMesh, Material>();

  /** Wears the default pieces at once (they load with the body); the host commits its first outfit afterwards. */
  constructor(private readonly host: UnderlayerHost) {
    this.wanted = this.idsFor(undefined, new Set());
    for (const id of this.wanted) {
      const mesh = this.create(id);
      if (mesh) this.attach(id, mesh);
    }
  }

  /** The pieces as body-mask inputs (region, cells): only the worn ones. */
  pieces(cellsOf: (id: string) => readonly number[] | undefined): UnderlayerPiece[] {
    return [...this.meshes.keys()].map((id) => ({ id, region: this.host.pieces.meta(id)?.region ?? '', hidesCells: cellsOf(id) ?? [] }));
  }

  /** Triangles of the drawn pieces (body.meta.json counts). */
  get triangles(): number {
    let sum = 0;
    for (const [id, mesh] of this.meshes) if (mesh.visible) sum += this.host.pieces.meta(id)?.triangles ?? 0;
    return sum;
  }

  /**
   * Shows the pieces and looks of `value` (absent = the defaults). Looks apply at once to the worn pieces; new pieces
   * swap in when loaded and prepared. Resolves when done or superseded.
   */
  async set(value: UnderlayerParams | undefined): Promise<void> {
    this.value = value;
    const failed = new Set<string>();
    let ids = this.idsFor(value, failed);
    const request = ++this.request;
    for (const [id, mesh] of this.meshes) if (ids.includes(id)) this.style(id, mesh);
    if (sameList(ids, this.wanted) && ids.every((id) => this.meshes.has(id))) return;
    this.wanted = ids;
    const missing = ids.filter((id) => !this.meshes.has(id));
    const loaded = await Promise.all(missing.map((id) => this.host.pieces.load(id)));
    if (request !== this.request) return;
    missing.forEach((id, i) => {
      if (!loaded[i]) failed.add(id);
    });
    if (failed.size > 0) ids = this.idsFor(value, failed);
    const fresh = new Map<string, SkinnedMesh>();
    for (const id of ids) {
      if (this.meshes.has(id)) continue;
      const mesh = this.create(id);
      if (mesh) fresh.set(id, mesh);
    }
    if (fresh.size > 0 && this.host.stage) await this.host.stage([...fresh.values()]);
    if (request !== this.request) {
      for (const mesh of fresh.values()) this.drop(mesh);
      return;
    }
    for (const [id, mesh] of [...this.meshes]) {
      if (ids.includes(id)) continue;
      this.meshes.delete(id);
      this.drop(mesh);
    }
    const next = new Map<string, SkinnedMesh>();
    for (const id of ids) {
      const mesh = this.meshes.get(id) ?? fresh.get(id);
      if (mesh) next.set(id, mesh);
    }
    this.meshes.clear();
    for (const [id, mesh] of next) {
      if (fresh.has(id)) this.attach(id, mesh);
      else this.meshes.set(id, mesh);
    }
    this.wanted = ids;
    this.host.commit();
  }

  /** Every look material is released; the pieces leave the rig. */
  dispose(): void {
    this.request++;
    for (const mesh of this.meshes.values()) this.drop(mesh);
    this.meshes.clear();
  }

  /** Piece ids for a value, without the styles whose files failed (they fall back to the default). */
  private idsFor(value: UnderlayerParams | undefined, failed: ReadonlySet<string>): string[] {
    const available = new Set([...this.host.pieces.available].filter((id) => !failed.has(id)));
    return underlayerPieceIds(this.host.sex, value, available).filter((id) => this.host.pieces.get(id) || available.has(id));
  }

  /** A character's own copy of a loaded piece, bound to its skeleton, prepared and styled (not in the rig yet). */
  private create(id: string): SkinnedMesh | null {
    const meta = this.host.pieces.meta(id);
    const gltf = this.host.pieces.get(id);
    if (!meta || !pieceMesh(gltf, id)) return null;
    const mesh = gltf ? cloneSkinned(gltf.scene).getObjectByName(id) : undefined;
    if (!(mesh instanceof SkinnedMesh)) return null;
    bindGarmentToSkeleton(mesh, this.host.skeleton);
    // Real cloth has an inside: double-sided garments never show holes when looking into a hem (B1).
    const material = mesh.material as Material;
    material.side = DoubleSide;
    // CLOTH1: stretch-fabric weave, hem bands and stitching, baked AO (shared material, patched once).
    patchUnderlayerFabric(mesh, this.host.weaves, meta.uvDensity);
    this.sources.set(mesh, material);
    this.host.prepare(mesh);
    this.style(id, mesh);
    return mesh;
  }

  private attach(id: string, mesh: SkinnedMesh): void {
    this.host.parent.add(mesh);
    this.meshes.set(id, mesh);
  }

  /** The piece's look: its own material without one, else the shared look material. */
  private style(id: string, mesh: SkinnedMesh): void {
    const meta = this.host.pieces.meta(id);
    const source = this.sources.get(mesh);
    if (!meta || !source) return;
    const look = pieceLook(this.value, meta.region);
    const previous = this.acquired.get(mesh);
    let material: Material = source;
    if (look) {
      material = acquireGarmentMaterial(source, `underlayer:${this.host.sex}:${id}`, resolveLook(look, underlayerLookDefaults(meta.color)), {
        uvDensity: meta.uvDensity, hideBits: 0, patterns: this.host.patterns, weaves: this.host.weaves, images: this.host.images,
        attributes: { ...fabricAttributesOf(mesh.geometry), zone: mesh.geometry.getAttribute('_zone') !== undefined },
      });
      this.acquired.set(mesh, material);
    } else {
      this.acquired.delete(mesh);
    }
    if (previous) releaseGarmentMaterial(previous);
    if (mesh.material === material) return;
    mesh.material = material;
    this.host.restyled(mesh);
  }

  private drop(mesh: SkinnedMesh): void {
    mesh.removeFromParent();
    const acquired = this.acquired.get(mesh);
    if (acquired) releaseGarmentMaterial(acquired);
    this.acquired.delete(mesh);
    const source = this.sources.get(mesh);
    if (source) mesh.material = source;
    this.host.release(mesh);
  }
}

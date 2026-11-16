// Underlayer piece files of one body (SWIM2, SPEC §40.4): body.meta.json lists every underlayer piece of the sex (all
// styles); the default pieces load with the body (bodyAsset.ts) and the others load the first time a character wears
// them, once per sex (shared by every character, like the GLB cache). A piece is ready when its GLB is parsed and its
// SMOOTH1 tables are fitted, so it never draws unsmoothed. No React.
import type { SkinnedMesh } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadGlb } from '../../assets/glbCache.ts';
import { subdivSource } from '../subdiv/subdivMesh.ts';
import type { BodyGarmentMeta } from './meta.ts';
import type { Sex } from './params.ts';

/** The skinned mesh of a piece GLB (named like the piece id), or null. */
export function pieceMesh(gltf: GLTF | undefined, id: string): SkinnedMesh | null {
  const mesh = gltf?.scene.getObjectByName(id) as SkinnedMesh | undefined;
  return mesh?.isSkinnedMesh ? mesh : null;
}

/** Names the shared geometry and fits its SMOOTH1 cage (once per geometry). */
export async function preparePiece(gltf: GLTF, id: string, sex: Sex): Promise<void> {
  const mesh = pieceMesh(gltf, id);
  if (!mesh) return;
  mesh.geometry.name ||= `${sex}.${id}`;
  await subdivSource(mesh.geometry, 'garment').ready;
}

export class UnderlayerPieces {
  /** Piece ids of the installed build (every style it has). */
  readonly available: ReadonlySet<string>;
  private readonly byId: ReadonlyMap<string, BodyGarmentMeta>;
  private readonly loaded = new Map<string, GLTF>();
  private readonly pending = new Map<string, Promise<GLTF | null>>();

  /**
   * `garments`: body.meta.json `garments`; `url(id)`: the piece file's URL, or null when the manifest has no
   * `garment.<id>` file; `eager`: the pieces loaded with the body.
   */
  constructor(
    garments: readonly BodyGarmentMeta[], private readonly sex: Sex, private readonly url: (id: string) => string | null,
    eager: ReadonlyMap<string, GLTF>,
  ) {
    this.byId = new Map(garments.map((g) => [g.id, g]));
    this.available = new Set(garments.filter((g) => url(g.id) !== null).map((g) => g.id));
    for (const [id, gltf] of eager) this.loaded.set(id, gltf);
  }

  meta(id: string): BodyGarmentMeta | undefined {
    return this.byId.get(id);
  }

  /** The piece GLB when it is loaded and prepared. */
  get(id: string): GLTF | undefined {
    return this.loaded.get(id);
  }

  /** Loads a piece (cached); null when it is not installed or failed (the next call retries). */
  load(id: string): Promise<GLTF | null> {
    const ready = this.loaded.get(id);
    if (ready) return Promise.resolve(ready);
    let pending = this.pending.get(id);
    if (pending) return pending;
    const url = this.available.has(id) ? this.url(id) : null;
    if (!url) return Promise.resolve(null);
    pending = loadGlb(url).then(async (gltf) => {
      await preparePiece(gltf, id, this.sex);
      this.loaded.set(id, gltf);
      return gltf;
    }).catch((error: unknown) => {
      console.warn(`Could not load underlayer piece ${id}`, error);
      return null;
    }).finally(() => this.pending.delete(id));
    this.pending.set(id, pending);
    return pending;
  }
}

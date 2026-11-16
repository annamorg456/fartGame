// Shared per-sex body data (SPEC §4.7, §6.4): the body GLB (body + head parts), the underlayer GLBs, the temporary
// idle clip, the meta file, the mask-cell split geometry and the aged skin texture (B6). Loaded once per sex and shared by every character;
// each character only owns its skeleton, morph influences, mask texture and material instances. SWIM2: only the
// default underlayer pieces load with the body; the other styles load the first time a character wears them
// (underlayerPieces.ts). The mask cells cover every piece of the build either way.
import { type AnimationClip, type BufferGeometry, type SkinnedMesh, SRGBColorSpace, type Texture } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadImageTexture } from '../../assets/imageDecode.ts';
import { trackLoad } from '../../assets/loadTracker.ts';
import { loadGlb } from '../../assets/glbCache.ts';
import type { AssetEntry } from '../../assets/manifest.ts';
import { triangleCells } from '../outfit/cells.ts';
import { type BodyCorrectives, loadBodyCorrectives } from '../softTissue/correctiveMorphs.ts';
import { splitByTriangleCell } from '../outfit/maskSplit.ts';
import { prepareMorphs } from '../morphs/morphState.ts';
import { defaultUnderlayerPieceIds } from '../outfit/underlayerStyles.ts';
import { subdivSource } from '../subdiv/subdivMesh.ts';
import { addBareChestMorphs, type BareChestShapes, fetchBareChest } from './bareChestMorphs.ts';
import { type BodyMeta, parseBodyMeta } from './meta.ts';
import type { Sex } from './params.ts';
import { preparePiece, UnderlayerPieces } from './underlayerPieces.ts';

export interface BodyAsset {
  sex: Sex;
  meta: BodyMeta;
  body: GLTF;
  /** SWIM2: the underlayer pieces of the build (defaults loaded, other styles on demand). */
  underlayer: UnderlayerPieces;
  /** Temporary default clip (B1 idle, retargeted per sex), until the clip library (B9). */
  idle: AnimationClip | null;
  /** Body geometry split along mask-cell borders (shared by every character of this sex). */
  split: BufferGeometry;
  /** Runtime cells hidden by each underlayer piece (by id) and garment (by manifest id), see outfit/cells.ts. */
  cellsOf: Map<string, number[]>;
  /** Neutral aged skin albedo, blended in by the age slider (SPEC §5.5); null on older assets. */
  agedSkin: Texture | null;
  /** FLESH2 (SPEC §39.4): pose-space corrective shapes (morph targets of `split`) and their groups; null when absent. */
  correctives: BodyCorrectives | null;
  /** BARE1 (SPEC §6.6): smooth-dome shapes for a bare top (morph targets of `split`); null when absent (male body). */
  bareChest: BareChestShapes | null;
}

export interface BodyAssetSource {
  get(id: string): AssetEntry | undefined;
  url(entry: AssetEntry, variant?: string): string;
}

export const bodyAssetId = (sex: Sex): string => `body.${sex}`;

const cache = new Map<string, Promise<BodyAsset>>();

export function loadBodyAsset(source: BodyAssetSource, sex: Sex): Promise<BodyAsset> {
  const entry = source.get(bodyAssetId(sex));
  if (!entry) return Promise.reject(new Error(`The ${sex} body is not installed (run the bodies pipeline stage)`));
  const key = source.url(entry);
  let pending = cache.get(key);
  if (!pending) {
    pending = load(source, entry, sex);
    pending.catch(() => cache.delete(key));
    cache.set(key, pending);
  }
  return pending;
}

async function load(source: BodyAssetSource, entry: AssetEntry, sex: Sex): Promise<BodyAsset> {
  const response = await fetch(source.url(entry, 'meta'));
  if (!response.ok) throw new Error(`Could not load the ${sex} body info (HTTP ${response.status})`);
  const meta = parseBodyMeta(await response.json());
  const clipFile = entry.files['clip.idle'];
  const agedFile = entry.files['skin.aged'];
  const pieceUrl = (id: string): string | null => (entry.files[`garment.${id}`] ? source.url(entry, `garment.${id}`) : null);
  // SWIM2: the default pieces now (every character wears them until it picks a style); older builds list only these.
  const defaults = new Set(defaultUnderlayerPieceIds(sex));
  const eager = meta.garments.filter((g) => defaults.has(g.id) && pieceUrl(g.id) !== null);
  const [body, idleGltf, agedSkin, ...garments] = await Promise.all([
    loadGlb(source.url(entry)),
    clipFile ? loadGlb(source.url(entry, 'clip.idle')) : Promise.resolve(null),
    agedFile ? loadUvTexture(source.url(entry, 'skin.aged')).catch(() => null) : Promise.resolve(null),
    ...eager.map((g) => loadGlb(pieceUrl(g.id) ?? '')),
  ]);
  const mesh = body.scene.getObjectByName('body') as SkinnedMesh | undefined;
  if (!mesh?.isSkinnedMesh) throw new Error(`The ${sex} body GLB has no skinned "body" mesh`);
  const { split, cellsOf } = maskGeometry(mesh.geometry, meta);
  split.name = `body.${sex}`;
  // BARE1: fetched meanwhile, added right after the correctives (a fixed morph order).
  const bareFetch = entry.files['bare_chest.json'] && entry.files['bare_chest.bin']
    ? fetchBareChest(source.url(entry, 'bare_chest.json'), source.url(entry, 'bare_chest.bin')).catch((error: unknown) => {
      console.warn(`Bare chest shapes of the ${sex} body could not load`, error);
      return null;
    })
    : Promise.resolve(null);
  // FLESH2: the corrective shapes match the rest positions, so they go in before SMOOTH1 fits the cage.
  const correctives = entry.files['correctives.json'] && entry.files['correctives.bin']
    ? await loadBodyCorrectives(source.url(entry, 'correctives.json'), source.url(entry, 'correctives.bin'), split).catch((error: unknown) => {
      console.warn(`Corrective shapes of the ${sex} body could not load`, error);
      return null;
    })
    : null;
  const bareData = await bareFetch;
  const bareChest = bareData ? addBareChestMorphs(split, bareData) : null;
  // SMOOTH1 (SPEC §5.9): the cages are fitted (smooth surface = measured shape) before anything draws them.
  // PERF11: the body's morph targets (71 + the correctives) are packed meanwhile, in steps, not in the first frame.
  await Promise.all([
    subdivSource(split, 'body').ready,
    prepareMorphs(split),
    ...eager.map((g, i) => {
      const gltf = garments[i] as GLTF | undefined;
      return gltf ? preparePiece(gltf, g.id, sex) : Promise.resolve();
    }),
  ]);
  return {
    sex, meta, body,
    underlayer: new UnderlayerPieces(meta.garments, sex, pieceUrl, new Map(eager.map((g, i) => [g.id, garments[i] as GLTF]))),
    idle: idleGltf?.animations[0] ?? null,
    split,
    cellsOf,
    agedSkin,
    correctives,
    bareChest,
  };
}

/**
 * Splits the body along triangle cells (SPEC §6.4). A triangle's cell is the intersection of its vertices' garment
 * sets (outfit/cells.ts), so every triangle inside a garment is culled with it.
 */
function maskGeometry(geometry: BufferGeometry, meta: BodyMeta): { split: BufferGeometry; cellsOf: Map<string, number[]> } {
  const index = geometry.getIndex();
  const cells = geometry.getAttribute('_maskcell');
  const owners = new Map<string, number[]>([
    ...meta.garments.map((g): [string, number[]] => [g.id, g.hidesCells]),
    ...Object.entries(meta.maskGarments ?? {}),
  ]);
  if (!index || !cells) return { split: splitByTriangleCell(geometry, '_maskcell'), cellsOf: owners };
  const perVertex = Array.from({ length: cells.count }, (_, i) => cells.getX(i));
  const result = triangleCells(index.array, perVertex, owners);
  const split = splitByTriangleCell(geometry, '_maskcell', result.triangles);
  split.userData.maskCellCount = Math.max(result.count, split.userData.maskCellCount as number);
  return { split, cellsOf: result.hides };
}

/**
 * A color texture laid out like the glTF body textures (no vertical flip). PERF10: tracked (renders wait for it).
 * PERF11: decoded off the main thread.
 */
async function loadUvTexture(url: string): Promise<Texture> {
  const texture = await trackLoad(loadImageTexture(url, false));
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

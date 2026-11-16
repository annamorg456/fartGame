// The contact shading of one character's outfit (CLOTH3, SPEC §40.6): when the worn pieces or their fabrics change,
// the hems of everything worn (garments, footwear, the watch and hats, the drawn underlayer pieces) darken the skin
// next to them (a body-UV map for the skin patch), and every garment worn over another darkens it along its hems (a
// map in the inner garment's UVs, keyed into its material). Everything is measured in bind space on the shared
// geometries, so maps are shared by every character with the same sex and worn hems (contactShadow.ts cache).
import type { BufferGeometry, SkinnedMesh, Texture } from 'three';
import { readArray } from '../hair/hairGeometry.ts';
import { acquireContactMap, OVERLAP_STRENGTH, rasterizeUv, releaseContactMap, SKIN_CONTACT_STRENGTH } from '../materials/contactShadow.ts';
import {
  contactBand, contactField, garmentThickness, type HemCaster, hemSegments, type HemSegments, layerOf, type OverlapGarment, restGaps,
  segmentMidpoints, selectOverlaps, THICKNESS_M,
} from './hemDistance.ts';

/** A worn piece: manifest id, its mesh and category, and its look's fabric. */
export interface WornPiece {
  id: string;
  mesh: SkinnedMesh;
  category: string | undefined;
  fabric: string;
}

/** An inner garment's overlap map and the key that identifies it (part of its material's cache key). */
export interface OverlapMap {
  key: string;
  texture: Texture;
}

interface GeoInfo {
  positions: Float32Array;
  segments: HemSegments;
  gaps: Float32Array | null;
  hemGaps: Float32Array | null;
}

const geoInfo = new WeakMap<BufferGeometry, GeoInfo>();
const selections = new Map<string, Array<[string, string]>>();
/** Accessories whose hems lie on the skin (straps, brims). */
const CASTING_ACCESSORIES = new Set(['garment.watch', 'garment.hat', 'garment.cap', 'watch', 'hat', 'cap']);

function info(mesh: SkinnedMesh, body: Float32Array | null): GeoInfo {
  const geometry = mesh.geometry;
  let entry = geoInfo.get(geometry);
  if (!entry) {
    const positions = readArray(mesh, 'position', true) ?? new Float32Array(0);
    const index = geometry.getIndex();
    entry = { positions, segments: hemSegments(positions, index ? index.array : null, readArray(mesh, '_inner')), gaps: null, hemGaps: null };
    geoInfo.set(geometry, entry);
  }
  if (body && !entry.gaps) {
    entry.gaps = restGaps(entry.positions, body);
    entry.hemGaps = restGaps(segmentMidpoints(entry.segments), body);
  }
  return entry;
}

const castsOnSkin = (piece: WornPiece): boolean => layerOf(piece.category) >= 0 || piece.category === 'footwear' || CASTING_ACCESSORIES.has(piece.id);

export class OutfitContacts {
  private held: Texture[] = [];
  private bodyPositions: Float32Array | null = null;

  constructor(private readonly opts: {
    sex: string;
    body: SkinnedMesh;
    /** The skin patch's uniforms (skin.ts). */
    skin: { ssHemShadow: { value: Texture | null }; ssHemOn: { value: number } };
  }) {}

  /**
   * Recomputes the maps for the worn pieces (`underlayer`: the drawn underlayer pieces, skin contact only). Returns the
   * overlap map of every garment worn under another one.
   */
  update(pieces: readonly WornPiece[], underlayer: readonly SkinnedMesh[] = []): Map<string, OverlapMap> {
    const body = this.bodyInfo();
    const next: Texture[] = [];
    const casting = pieces.filter(castsOnSkin);
    const casters = (list: readonly WornPiece[], strength: number): HemCaster[] => list.map((p) => ({
      segments: info(p.mesh, body).segments, band: contactBand(garmentThickness(p.id, p.fabric)), strength,
    }));
    // Skin: every worn hem.
    const bandKey = (p: WornPiece): string => `${p.id}:${contactBand(garmentThickness(p.id, p.fabric)).toFixed(4)}`;
    const skinKey = `skin|${this.opts.sex}|${[...casting.map(bandKey), ...underlayer.map((m) => `u.${m.geometry.uuid}`)].sort().join(',')}`;
    const skinCasters = (): HemCaster[] => [
      ...casters(casting, SKIN_CONTACT_STRENGTH),
      ...underlayer.map((m) => ({ segments: info(m, body).segments, band: contactBand(THICKNESS_M.lycra), strength: SKIN_CONTACT_STRENGTH })),
    ];
    const skin = casting.length || underlayer.length
      ? acquireContactMap(skinKey, () => this.rasterize(this.opts.body, this.bodyPositions, skinCasters()))
      : null;
    if (skin) next.push(skin);
    this.opts.skin.ssHemShadow.value = skin;
    this.opts.skin.ssHemOn.value = skin ? 1 : 0;
    // Garments under garments.
    const overlaps = new Map<string, OverlapMap>();
    const layered = pieces.filter((p) => layerOf(p.category) >= 0);
    if (layered.length > 1 && body) {
      const pairs = this.pairs(layered, body);
      for (const inner of layered) {
        const outers = pairs.filter(([, b]) => b === inner.id).map(([a]) => layered.find((p) => p.id === a)!).filter(Boolean);
        if (!outers.length) continue;
        const key = `overlap|${this.opts.sex}|${inner.id}|${outers.map(bandKey).sort().join(',')}`;
        const texture = acquireContactMap(key, () => this.rasterize(inner.mesh, info(inner.mesh, body).positions, casters(outers, OVERLAP_STRENGTH)));
        if (!texture) continue;
        next.push(texture);
        overlaps.set(inner.id, { key, texture });
      }
    }
    for (const texture of this.held) releaseContactMap(texture);
    this.held = next;
    return overlaps;
  }

  dispose(): void {
    for (const texture of this.held) releaseContactMap(texture);
    this.held = [];
    this.opts.skin.ssHemShadow.value = null;
    this.opts.skin.ssHemOn.value = 0;
  }

  private bodyInfo(): Float32Array | null {
    this.bodyPositions ??= readArray(this.opts.body, 'position', true);
    return this.bodyPositions;
  }

  /** Overlapping pairs of the worn garments (cached per sex and worn set). */
  private pairs(layered: readonly WornPiece[], body: Float32Array): Array<[string, string]> {
    const key = `${this.opts.sex}|${layered.map((p) => p.id).sort().join(',')}`;
    let hit = selections.get(key);
    if (!hit) {
      hit = selectOverlaps(layered.map((p): OverlapGarment => {
        const g = info(p.mesh, body);
        return { id: p.id, category: p.category, positions: g.positions, gaps: g.gaps!, segments: g.segments, hemGaps: g.hemGaps! };
      }));
      selections.set(key, hit);
    }
    return hit;
  }

  /** The contact field of `casters` over a mesh's vertices, rasterized in its UVs (null: no UVs or nothing dark). */
  private rasterize(mesh: SkinnedMesh, positions: Float32Array | null, casters: readonly HemCaster[]): Uint8Array | null {
    const uv = mesh.geometry.getAttribute('uv');
    if (!positions || !uv) return null;
    const field = contactField(positions, casters);
    if (!field.some((v) => v > 0.002)) return null;
    const index = mesh.geometry.getIndex();
    return rasterizeUv(readArray(mesh, 'uv') ?? new Float32Array(0), index ? index.array : null, field);
  }
}

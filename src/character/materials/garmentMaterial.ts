// Garment materials (SPEC §6.5): the pipeline ships neutral textures (grayscale detail, mean 0.5 sRGB); the runtime
// builds a MeshPhysicalMaterial per garment file and resolved look: the fabric preset (roughness, sheen, clearcoat,
// specular, metalness), the main color, and a pattern mask mixing the main and secondary colors, tiled at a size
// normalized by the garment's UV density and rotated (garmentPrints.ts). SWIM1 (§40.3): zone colors (trim, ties,
// hardware with its finish) and imported images (tiled or a placed print; garmentShader.ts). Materials are shared by
// every character with the same look (reference counted, disposed when no mesh uses them), so matching outfits share
// one material. Inner garments under outerwear also get the pair-mask cull patch (outfit/pairMasks.ts), keyed by the
// worn outer layers. CLOTH3 (SPEC §40.6): the fabric's fold uniforms (foldShader.ts; satin gets three's anisotropy for
// a sheen along the folds), denim wear and rib relief, and the overlap map of the garments worn over this one (its key
// is part of the cache key, so characters with other outer layers get their own material on the same program).
import { Color, DoubleSide, type Material, MeshPhysicalMaterial, type MeshStandardMaterial, type Texture } from 'three';
import { patchPairCull } from '../outfit/pairMasks.ts';
import { FOLD_FABRICS } from './foldMaps.ts';
import { setMaterialFolds } from './foldShader.ts';
import { type FabricAttributes, fabricUniforms, patchFabricDetail, setWeave, type WeaveLoader } from './fabricDetail.ts';
import { DEFAULT_UV_DENSITY, FABRIC_PRESETS, FABRIC_WEAVES, lookKey, type PatternId, type ResolvedLook } from './garmentLook.ts';
import { printMatrix, tileMatrix } from './garmentPrints.ts';
import { garmentUniforms, patchGarmentLook, setUvRows } from './garmentShader.ts';
import { HARDWARE_PRESETS, IMAGE_TILE_M, PRINT_SIZE_M } from './swimLook.ts';
import { CARD_TEXTURE_MEAN_LINEAR } from './tint.ts';

export interface PatternTexture {
  mask: Texture;
  /** Tile width in metres at scale 1. */
  tileM: number;
}

/** Loads the mask of a pattern (null when the pattern is not installed). */
export type PatternLoader = (pattern: PatternId) => Promise<PatternTexture | null>;

export interface ImageTexture {
  /** sRGB, opaque (alpha ignored). */
  texture: Texture;
  /** Height / width. */
  aspect: number;
}

/** SWIM1: loads an imported image (`SceneDoc.imports` id) as a texture (null when its bytes are missing). */
export type ImageLoader = (importId: string) => Promise<ImageTexture | null>;

interface CacheEntry {
  material: MeshPhysicalMaterial;
  users: number;
}

const cache = new Map<string, CacheEntry>();

export interface GarmentMaterialOptions {
  /** UV units per metre of this garment file (manifest `slot.uvDensity`). */
  uvDensity?: number;
  /** Worn outer-layer bits to cull (0 = no culling). */
  hideBits: number;
  patterns: PatternLoader;
  /** CLOTH1: weave maps per fabric (absent = no weave detail). */
  weaves?: WeaveLoader;
  /** SWIM1: imported images (absent = image looks show the fabric only). */
  images?: ImageLoader;
  /** SWIM1: default UV centre of a placed print (manifest `slot.swim.printCenter[sex]`). */
  printCenter?: readonly [number, number];
  /** CLOTH1: per-vertex hem coordinates and baked AO; SWIM1: the `_zone` attribute. */
  attributes?: FabricAttributes & { zone?: boolean };
  /** CLOTH3: the overlap map of the garments worn over this one (outfit/outfitContacts.ts). */
  overlap?: { key: string; texture: Texture };
}

/**
 * Takes a reference to the shared material of a garment file (`fileKey`, e.g. its URL) with a look. Call
 * `releaseGarmentMaterial` when the mesh stops using it.
 */
export function acquireGarmentMaterial(source: Material, fileKey: string, look: ResolvedLook, options: GarmentMaterialOptions): MeshPhysicalMaterial {
  const attributes = options.attributes ?? { hem: false, ao: false };
  const zone = attributes.zone === true;
  const key = `${fileKey}|${lookKey(look)}|${options.hideBits}|${attributes.hem ? 'h' : ''}${attributes.ao ? 'a' : ''}${attributes.inner ? 'i' : ''}${zone ? 'z' : ''}|${options.overlap?.key ?? ''}`;
  const cached = cache.get(key);
  if (cached) {
    cached.users++;
    return cached.material;
  }
  const src = source as MeshStandardMaterial;
  const preset = FABRIC_PRESETS[look.fabric];
  const material = new MeshPhysicalMaterial({
    map: src.map ?? null, normalMap: src.normalMap ?? null,
    roughness: preset.roughness, metalness: preset.metalness ?? 0,
    sheen: preset.sheen, sheenRoughness: preset.sheenRoughness, sheenColor: new Color(look.color),
    clearcoat: preset.clearcoat, clearcoatRoughness: preset.clearcoatRoughness, specularIntensity: preset.specularIntensity,
    // Real cloth has an inside: looking into a hem shows fabric, not a hole (B1).
    side: DoubleSide,
  });
  if (src.normalMap) material.normalScale.copy(src.normalScale).multiplyScalar(preset.normalScale);
  // Textured: divide by the neutral texture mean so the average is the chosen color; untextured (generated) garments
  // multiply white by the color in the shader.
  material.color.setScalar(src.map ? 1 / CARD_TEXTURE_MEAN_LINEAR : 1);
  material.name = fileKey;
  const uniforms = garmentUniforms(look.color, look.secondary);
  if (look.trim) {
    uniforms.ssTrim.value.set(look.trim);
    uniforms.ssTrimOn.value = 1;
  }
  if (look.ties) {
    uniforms.ssTies.value.set(look.ties);
    uniforms.ssTiesOn.value = 1;
  }
  const hardware = HARDWARE_PRESETS[look.hardwareFinish];
  uniforms.ssHardware.value.set(look.hardware);
  uniforms.ssHwMetal.value = hardware.metalness;
  uniforms.ssHwRough.value = hardware.roughness;
  patchGarmentLook(material, uniforms, zone);
  if (options.hideBits > 0) patchPairCull(material, { value: options.hideBits });
  // CLOTH1: weave relief at real-world scale, stitching along hems and seams, baked AO (SPEC §40.2).
  const fabric = fabricUniforms();
  const folds = FOLD_FABRICS[look.fabric] ?? FOLD_FABRICS.cotton;
  fabric.ssWear.value = folds.wear;
  fabric.ssRib.value = folds.rib;
  if (options.overlap) {
    fabric.ssOverlapMap.value = options.overlap.texture;
    fabric.ssOverlapOn.value = 1;
  }
  patchFabricDetail(material, fabric, attributes);
  // CLOTH3: static folds per fabric (drawn by the wrinkle patch); satin's highlight runs along them.
  setMaterialFolds(material, look.fabric);
  if (folds.aniso > 0) material.anisotropy = folds.aniso;
  const uvDensity = options.uvDensity ?? DEFAULT_UV_DENSITY;
  const weave = FABRIC_WEAVES[look.fabric];
  void options.weaves?.(weave.weave).then((maps) => {
    if (maps) setWeave(fabric, maps, uvDensity, weave.strength);
  }).catch((error: unknown) => console.warn(`Could not load weave ${weave.weave}`, error));
  if (look.pattern !== 'plain') {
    void options.patterns(look.pattern).then((pattern) => {
      if (!pattern) return;
      uniforms.ssPatternMap.value = pattern.mask;
      setUvRows(uniforms.ssPatRow0, uniforms.ssPatRow1,
        tileMatrix({ tileM: pattern.tileM, scale: look.patternScale, rotationDeg: look.patternRotation, uvDensity }));
      uniforms.ssPatternOn.value = 1;
    }).catch((error: unknown) => console.warn(`Could not load pattern ${look.pattern}`, error));
  }
  const image = look.image;
  if (image && options.images) {
    void options.images(image.importId).then((loaded) => {
      if (!loaded) return;
      uniforms.ssImageMap.value = loaded.texture;
      const m = image.mode === 'tile'
        ? tileMatrix({ tileM: IMAGE_TILE_M, aspect: loaded.aspect, scale: image.scale, rotationDeg: image.rotation, uvDensity })
        : printMatrix({
          center: options.printCenter, offset: image.offset, sizeM: PRINT_SIZE_M, aspect: loaded.aspect, scale: image.scale,
          rotationDeg: image.rotation, uvDensity,
        });
      setUvRows(uniforms.ssImgRow0, uniforms.ssImgRow1, m);
      uniforms.ssImageMode.value = image.mode === 'tile' ? 1 : 2;
    }).catch((error: unknown) => console.warn(`Could not load imported image ${image.importId}`, error));
  }
  cache.set(key, { material, users: 1 });
  return material;
}

/** Drops one reference; the material is disposed when no mesh uses it any more. */
export function releaseGarmentMaterial(material: Material): void {
  for (const [key, entry] of cache) {
    if (entry.material !== material) continue;
    entry.users--;
    if (entry.users <= 0) {
      cache.delete(key);
      material.dispose();
    }
    return;
  }
}

/** Number of distinct garment materials alive (dev HUD / tests). */
export const garmentMaterialCount = (): number => cache.size;

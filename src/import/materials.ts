// Editable materials for imported models (SPEC §12, B16). FBX and OBJ/MTL give Phong or Lambert materials, glTF gives
// standard ones; everything becomes a MeshStandardMaterial (keeping color, maps, opacity, emissive), so the prop
// material overrides (color, roughness, metalness, texture: SPEC §9.3) and the lighting rules work the same on every
// prop. Each material gets a unique name: it is the slot key the overrides are stored under.
import type { ImportedMaterialInfo } from '../document/types.ts';
import {
  Color, type Material, type Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, type Object3D, type Texture,
} from 'three';

/** Names that must not be used as record keys. */
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

/** A unique slot name for a material (empty names become "Material"; duplicates get " 2", " 3"…). */
export function uniqueMaterialName(name: string, taken: Set<string>): string {
  let base = name.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Material';
  if (RESERVED.has(base)) base = `${base} material`;
  let candidate = base;
  for (let i = 2; taken.has(candidate); i++) candidate = `${base} ${i}`;
  taken.add(candidate);
  return candidate;
}

/** Phong shininess (0–1000ish) → standard roughness (0.05–1). */
export function roughnessFromShininess(shininess: number): number {
  if (!Number.isFinite(shininess) || shininess <= 0) return 1;
  return Math.min(1, Math.max(0.05, 1 - Math.sqrt(Math.min(shininess, 1000) / 1000) * 0.95));
}

type LegacyMaterial = MeshPhongMaterial | MeshLambertMaterial | MeshBasicMaterial;

function isLegacy(material: Material): material is LegacyMaterial {
  return material instanceof MeshPhongMaterial || material instanceof MeshLambertMaterial || material instanceof MeshBasicMaterial;
}

/** A standard material equivalent to `material` (standard and physical materials are kept as they are). */
export function toStandard(material: Material): MeshStandardMaterial {
  if (material instanceof MeshStandardMaterial) return material;
  const out = new MeshStandardMaterial({ name: material.name, roughness: 0.8, metalness: 0 });
  out.side = material.side;
  out.transparent = material.transparent;
  out.opacity = material.opacity;
  out.alphaTest = material.alphaTest;
  out.depthWrite = material.depthWrite;
  out.vertexColors = material.vertexColors;
  if (isLegacy(material)) {
    out.color.copy(material.color);
    out.map = material.map;
    out.alphaMap = material.alphaMap;
    out.aoMap = material.aoMap;
    if (material instanceof MeshBasicMaterial) {
      out.roughness = 1;
    } else {
      out.emissive.copy(material.emissive);
      out.emissiveMap = material.emissiveMap;
      out.emissiveIntensity = Math.min(1, material.emissiveIntensity);
      out.normalMap = material.normalMap;
      if (material.normalMap) out.normalScale.copy(material.normalScale);
      out.bumpMap = material.bumpMap;
      out.bumpScale = material.bumpScale;
    }
    if (material instanceof MeshPhongMaterial) out.roughness = roughnessFromShininess(material.shininess);
  } else {
    const color = (material as Material & { color?: Color }).color;
    if (color instanceof Color) out.color.copy(color);
  }
  // Fully transparent imports (a common exporter bug) would be invisible: keep them visible.
  if (out.transparent && out.opacity < 0.02) out.opacity = 1;
  material.dispose();
  return out;
}

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

/** Color textures are sRGB (OBJ/FBX loaders already mark them; glTF does). */
function markColorTextures(material: MeshStandardMaterial): void {
  const textures: Array<Texture | null> = [material.map, material.emissiveMap];
  for (const t of textures) if (t && t.colorSpace === '') t.colorSpace = 'srgb';
}

/**
 * Converts every material under `root` to a standard material with a unique name (shared materials stay shared) and
 * returns the slots: name and original color (sRGB hex).
 */
export function convertMaterials(root: Object3D): ImportedMaterialInfo[] {
  const converted = new Map<Material, MeshStandardMaterial>();
  const taken = new Set<string>();
  const slots: ImportedMaterialInfo[] = [];
  const r2 = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
  const convert = (material: Material): MeshStandardMaterial => {
    let out = converted.get(material);
    if (!out) {
      out = toStandard(material);
      out.name = uniqueMaterialName(material.name, taken);
      markColorTextures(out);
      out.envMapIntensity = 1;
      converted.set(material, out);
      slots.push({ name: out.name, color: `#${out.color.getHexString()}`, roughness: r2(out.roughness), metalness: r2(out.metalness) });
    }
    return out;
  };
  root.traverse((object) => {
    if (!isMesh(object)) return;
    object.material = Array.isArray(object.material) ? object.material.map(convert) : convert(object.material);
  });
  return slots;
}

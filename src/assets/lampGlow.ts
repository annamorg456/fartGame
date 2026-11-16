// Glowing lamp shades and bulbs (SPEC §9.4: toggling a lamp turns its light and its glowing shade on or off).
// The lamp's `shade` and `bulb` materials get an emissive look per instance: shared GLB materials are cloned once
// per mesh, per-instance material-override clones are painted directly. Material overrides re-apply the glow after
// they swap materials, so the two never fight. No React.
import { type Material, type Mesh, MeshStandardMaterial, type Object3D } from 'three';

const SPEC = 'ssLampGlow';
const CLONES = 'ssLampGlowClones';
/** Marks a material owned by one instance (safe to modify in place). */
export const INSTANCE_FLAG = 'ssInstance';

/** Emissive strength of a lit shade and bulb (scene-linear, before exposure). */
const SHADE_GLOW = 0.9;
const BULB_GLOW = 6;

export interface GlowSpec {
  /** 0 = off. */
  level: number;
  /** Light color, sRGB hex. */
  color: string;
}

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

function paint(material: MeshStandardMaterial, spec: GlowSpec, bulb: boolean): void {
  if (spec.level <= 0) {
    material.emissive.set('#000000');
    material.emissiveIntensity = 0;
    return;
  }
  // The shade glows in its own color warmed by the light; the bulb glows in the light color.
  material.emissive.set(spec.color);
  if (!bulb) material.emissive.multiply(material.color);
  material.emissiveIntensity = (bulb ? BULB_GLOW : SHADE_GLOW) * spec.level;
}

/** Re-applies the lamp glow stored on `root` (no-op for props that are not lamps). */
export function applyLampGlow(root: Object3D): void {
  const spec = root.userData[SPEC] as GlowSpec | undefined;
  if (!spec) return;
  root.traverse((node) => {
    if (!isMesh(node)) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    let swapped = false;
    const next = materials.map((material) => {
      if ((material.name !== 'shade' && material.name !== 'bulb') || !(material instanceof MeshStandardMaterial)) return material;
      let target = material;
      if (!material.userData[INSTANCE_FLAG]) {
        let clones = node.userData[CLONES] as Map<Material, MeshStandardMaterial> | undefined;
        if (!clones) {
          clones = new Map();
          node.userData[CLONES] = clones;
        }
        let clone = clones.get(material);
        if (!clone) {
          clone = material.clone();
          clone.userData[INSTANCE_FLAG] = true;
          clones.set(material, clone);
        }
        target = clone;
        swapped = true;
      }
      paint(target, spec, material.name === 'bulb');
      return target;
    });
    if (swapped) node.material = Array.isArray(node.material) ? next : (next[0] ?? node.material);
  });
}

export function setLampGlow(root: Object3D, spec: GlowSpec): void {
  root.userData[SPEC] = spec;
  applyLampGlow(root);
}

/** Disposes the glow clones (when the lamp's model is discarded). */
export function disposeLampGlow(root: Object3D): void {
  delete root.userData[SPEC];
  root.traverse((node) => {
    const clones = node.userData[CLONES] as Map<Material, MeshStandardMaterial> | undefined;
    if (!clones) return;
    for (const clone of clones.values()) clone.dispose();
    delete node.userData[CLONES];
  });
}

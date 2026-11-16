// Glass (BOX1, SPEC §37.2): the glass panels of the prank boxes come from the GLB as MeshPhysicalMaterial with
// transmission (KHR_materials_transmission). Preview and Final keep it (physical transmission, environment
// reflections); Solid swaps in a cheap transparent standard material (no transmission pass). Glass never casts shadows,
// so a character inside stays lit and visible; the cheap version does not write depth, so it sorts after the opaque
// character inside. Swapping works from the mesh's current material either way, so it can follow material overrides
// (which reset meshes to their originals). three.js only, no React.
// Follow-up #22: hollow props (the prank boxes) use **thin** glass with real lights instead: reflections, clearcoat and
// Fresnel but no transmission, because three.js renders transmission from opaque objects only, which hid the smoke
// trapped inside a glass box (and anything else transparent behind the panels).
// PERF3 (SPEC §45.3): the editor's quality profile (Preview) asks for thin glass everywhere (`transmission: 'thin'`), so
// three never runs its transmission pre-pass (a second full-resolution opaque render) in the editor; Final and renders
// keep physical glass.
import { type Material, type Mesh, MeshPhysicalMaterial, MeshStandardMaterial, type Object3D } from 'three';

export type GlassMode = 'physical' | 'thin' | 'cheap';

/** Opacity of the cheap Solid-mode glass. */
export const CHEAP_GLASS_OPACITY = 0.22;
/** Opacity of the thin glass of hollow props (reflections carry most of the look). */
export const THIN_GLASS_OPACITY = 0.14;

const PHYSICAL = 'ssGlassPhysical';

const cheapCache = new WeakMap<MeshPhysicalMaterial, MeshStandardMaterial>();

/**
 * Meshes currently drawn with see-through (thin or cheap) glass. The soft-particle depth prepass leaves them out, or
 * smoke behind the glass would count as hidden behind a wall and fade away (viewport/particles/ParticleDepth.tsx).
 */
export const seeThroughGlass = new Set<Mesh>();
const thinCache = new WeakMap<MeshPhysicalMaterial, MeshPhysicalMaterial>();

/** PERF3: models whose glass is thin only because the editor profile asked for it (the render probe expects none). */
export const profileThinGlass = new Set<Object3D>();

/** Physical glass: a MeshPhysicalMaterial with transmission. */
export function isGlass(material: Material): material is MeshPhysicalMaterial {
  return material instanceof MeshPhysicalMaterial && material.transmission > 0;
}

/**
 * The viewport mode's glass: real lights (Final, exports) use physical transmission, or thin glass on hollow props (so
 * what is inside, smoke included, shows) and wherever the profile asks for thin glass (PERF3: Preview); Solid the
 * cheap one.
 */
export function glassModeFor(lights: boolean, hollow = false, transmission: 'physical' | 'thin' = 'physical'): GlassMode {
  if (!lights) return 'cheap';
  return hollow || transmission === 'thin' ? 'thin' : 'physical';
}

/** The thin stand-in of a physical glass material: transparent, glossy, no transmission (shared per original). */
export function thinGlass(physical: MeshPhysicalMaterial): MeshPhysicalMaterial {
  let thin = thinCache.get(physical);
  if (!thin) {
    thin = new MeshPhysicalMaterial({
      name: physical.name, color: physical.color.clone(), roughness: Math.min(physical.roughness, 0.06), metalness: 0,
      transparent: true, opacity: THIN_GLASS_OPACITY, depthWrite: false, clearcoat: 1, clearcoatRoughness: 0.03,
      ior: physical.ior, specularIntensity: 1, envMapIntensity: 1.2,
    });
    thin.userData[PHYSICAL] = physical;
    thinCache.set(physical, thin);
  }
  return thin;
}

/** The cheap stand-in of a physical glass material (shared per original). */
export function cheapGlass(physical: MeshPhysicalMaterial): MeshStandardMaterial {
  let cheap = cheapCache.get(physical);
  if (!cheap) {
    cheap = new MeshStandardMaterial({
      name: physical.name, color: physical.color.clone(), roughness: Math.min(physical.roughness, 0.2), metalness: 0,
      transparent: true, opacity: CHEAP_GLASS_OPACITY, depthWrite: false,
    });
    cheap.userData[PHYSICAL] = physical;
    cheapCache.set(physical, cheap);
  }
  return cheap;
}

function swap(material: Material, mode: GlassMode): Material {
  const physical = (material.userData[PHYSICAL] as MeshPhysicalMaterial | undefined) ?? (isGlass(material) ? material : undefined);
  if (!physical) return material;
  if (mode === 'physical') return physical;
  return mode === 'thin' ? thinGlass(physical) : cheapGlass(physical);
}

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

/** Puts every glass material under `root` into the given mode. Returns true when the model has glass. */
export function applyGlassMode(root: Object3D, mode: GlassMode): boolean {
  let found = false;
  root.traverse((object) => {
    if (!isMesh(object)) return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    const next = list.map((m) => swap(m, mode));
    const glassy = next.some((m) => isGlass(m) || m.userData[PHYSICAL] !== undefined);
    if (!glassy) return;
    found = true;
    object.castShadow = false;
    if (mode === 'physical') seeThroughGlass.delete(object);
    else seeThroughGlass.add(object);
    if (next.every((m, i) => m === list[i])) return;
    object.material = Array.isArray(object.material) ? next : (next[0] ?? object.material);
  });
  return found;
}

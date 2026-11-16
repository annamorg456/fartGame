// Applies a prop's material overrides (SPEC §9.3) to its instantiated model. The GLB cache shares materials
// between instances, so a slot with a look of its own gets a per-instance clone; slots without one go back to the
// shared original. Fabric slots always carry their fabric texture (the slot default until the user picks another).
import { type Material, type Mesh, MeshPhysicalMaterial, MeshStandardMaterial, type Object3D } from 'three';
import type { MaterialOverride } from '../document/types.ts';
import { applyLampGlow, INSTANCE_FLAG } from './lampGlow.ts';
import type { MaterialSlot } from './manifest.ts';
import type { SurfaceTextures } from './textureCache.ts';

export interface ResolvedTexture {
  textures: SurfaceTextures;
  roughness: number;
  sheen?: number;
}

interface MeshState {
  originals: Material[];
  clones: Map<string, MeshStandardMaterial>;
}

const STATE = 'ssMaterialState';

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

function stateOf(mesh: Mesh): MeshState {
  let state = mesh.userData[STATE] as MeshState | undefined;
  if (!state) {
    state = { originals: Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material], clones: new Map() };
    mesh.userData[STATE] = state;
  }
  return state;
}

/**
 * B16: swaps a mesh's base material (`from` → `to`) so later override passes keep it (TV and frame images replace
 * the screen or artwork material per instance, src/import/imageTargets.ts).
 */
export function replaceBaseMaterial(mesh: Mesh, from: Material, to: Material): void {
  const state = mesh.userData[STATE] as MeshState | undefined;
  if (!state) return;
  state.originals = state.originals.map((m) => (m === from ? to : m));
}

/** The texture id a slot shows: the override's, else the slot's default fabric. */
export function slotTextureId(slot: MaterialSlot, override: MaterialOverride | undefined): string | undefined {
  return override?.textureId ?? (slot.kind === 'fabric' ? slot.texture : undefined);
}

function cloneFor(original: Material, key: string, state: MeshState, physical: boolean): MeshStandardMaterial {
  const existing = state.clones.get(key);
  if (existing && (existing instanceof MeshPhysicalMaterial) === physical) return existing;
  existing?.dispose();
  const base = original instanceof MeshStandardMaterial ? original : new MeshStandardMaterial();
  let clone: MeshStandardMaterial;
  if (physical) {
    // MeshPhysicalMaterial.copy expects a physical source; copy the standard part only.
    clone = new MeshPhysicalMaterial();
    MeshStandardMaterial.prototype.copy.call(clone, base);
  } else {
    clone = base.clone();
  }
  clone.name = original.name;
  clone.userData[INSTANCE_FLAG] = true;
  state.clones.set(key, clone);
  return clone;
}

export function applyMaterialOverrides(
  root: Object3D,
  slots: readonly MaterialSlot[],
  overrides: Readonly<Record<string, MaterialOverride>>,
  textures: ReadonlyMap<string, ResolvedTexture>,
): void {
  const slotByMaterial = new Map<string, MaterialSlot>();
  for (const slot of slots) for (const target of slot.targets) slotByMaterial.set(target, slot);

  root.traverse((object) => {
    if (!isMesh(object)) return;
    const state = stateOf(object);
    const next = state.originals.map((original, index) => {
      const slot = slotByMaterial.get(original.name);
      if (!slot) return original;
      const override = overrides[slot.slot];
      const textureId = slotTextureId(slot, override);
      const resolved = textureId ? textures.get(textureId) : undefined;
      if (!override && !resolved) return original;
      const clone = cloneFor(original, `${index}:${original.name}`, state, (resolved?.sheen ?? 0) > 0);
      const base = original as MeshStandardMaterial;
      if (resolved) {
        clone.map = resolved.textures.map;
        clone.normalMap = resolved.textures.normalMap;
        clone.roughnessMap = resolved.textures.roughnessMap;
        clone.roughness = resolved.roughness;
        if (clone instanceof MeshPhysicalMaterial) {
          clone.sheen = resolved.sheen ?? 0;
          clone.sheenRoughness = 0.5;
          clone.sheenColor.set('#ffffff');
        }
      } else {
        clone.map = base.map ?? null;
        clone.normalMap = base.normalMap ?? null;
        clone.roughnessMap = base.roughnessMap ?? null;
        clone.roughness = base.roughness ?? 1;
      }
      clone.color.set(override?.color ?? slot.default);
      if (override?.roughness !== undefined) clone.roughness = override.roughness;
      if (override?.metalness !== undefined) clone.metalness = override.metalness;
      clone.needsUpdate = true;
      return clone;
    });
    object.material = Array.isArray(object.material) ? next : (next[0] ?? object.material);
  });
  // Lamps: the swapped-in materials get the shade/bulb glow back.
  applyLampGlow(root);
}

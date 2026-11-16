// Character culling in every pass (PERF4, SPEC §45.4): with the profile's characterCulling (the editor) every
// character mesh (skinned sources, smooth views) gets its posed-bone sphere as bounds and culling on, so the main
// pass, AO, the particle prepass and the shadow maps skip characters their camera cannot see. Applied once per frame
// after posing and SMOOTH1, before anything renders; without the field (renders) every mesh gets its own bounds and
// culling off back, so renders draw exactly what they drew before. React-free apart from the registries it reads.
import { Sphere } from 'three';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { type Bounded, characterParts, characterSphere, localSphere } from './characterBounds.ts';

interface Applied {
  /** The mesh's own bounds before culling was applied. */
  sphere: Sphere | null;
  /** Frame the mesh was last bounded in. */
  frame: number;
}

const applied = new Map<Bounded, Applied>();
const world = new Sphere();
let frame = 0;

/** What the last frame's culling covered (perf HUD). */
export const characterCullingStats = { characters: 0, meshes: 0 };

/** Bounds and culling for every character mesh (`on`), or everything back as created (off). Once per frame. */
export function applyCharacterCulling(on: boolean): void {
  if (!on) {
    restoreCharacterCulling();
    return;
  }
  frame++;
  let characters = 0;
  for (const [, runtime] of characterRuntimes.entries()) {
    const { bones, meshes } = characterParts(runtime);
    if (bones.length === 0) continue;
    characters++;
    characterSphere(bones, world);
    for (const mesh of meshes) {
      let entry = applied.get(mesh);
      if (!entry) applied.set(mesh, (entry = { sphere: mesh.boundingSphere, frame }));
      entry.frame = frame;
      mesh.boundingSphere = localSphere(mesh, world);
      mesh.frustumCulled = true;
    }
  }
  // Meshes that left their character (outfit changes, removed characters): back as they were, then forgotten.
  for (const [mesh, entry] of applied) {
    if (entry.frame === frame) continue;
    mesh.boundingSphere = entry.sphere;
    mesh.frustumCulled = false;
    applied.delete(mesh);
  }
  characterCullingStats.characters = characters;
  characterCullingStats.meshes = applied.size;
}

/** Every bounded mesh back to its own bounds and culling off. */
export function restoreCharacterCulling(): void {
  for (const [mesh, entry] of applied) {
    mesh.boundingSphere = entry.sphere;
    mesh.frustumCulled = false;
  }
  applied.clear();
  characterCullingStats.characters = 0;
  characterCullingStats.meshes = 0;
}

/** PERF4 probe: true while any character mesh carries the culling bounds. */
export const characterCullingActive = (): boolean => applied.size > 0;

// What the editor's shadow maps draw (PERF2, SPEC §45.2), applied around each shadow render only (cache.ts calls
// it), so the main pass, picking and every other pass see the scene unchanged:
// - 'cage' casters: every subdivided character mesh casts from its level-0 cage (deformPass castFromCage) instead of
//   its smooth view; level-0 characters already draw their skinned cage.
// - Culling: character meshes have frustumCulled off (skinned bounds do not follow the animation). For the shadow
//   pass they get a bounding sphere around their posed bones (padded for flesh, garments and hair) and culling on, so
//   lights whose frustum (or cube face) misses a character skip it. PERF4: the bounds live in
//   src/viewport/culling/characterBounds.ts; with the profile's characterCulling every pass is culled already and
//   this step finds nothing left to bound.
// Renders use the 'view' casters and no culling: this is then a no-op. React-free apart from the registries it reads.
import { Sphere } from 'three';
import { subdivMeshes } from '../../character/subdiv/deformPass.ts';
import type { QualityProfile } from '../../quality/index.ts';
import { type Bounded, characterParts, characterSphere, localSphere } from '../culling/characterBounds.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

const world = new Sphere();

interface Saved {
  mesh: Bounded;
  sphere: Sphere | null;
}

const saved: Saved[] = [];

function cullCharacters(): void {
  for (const [, runtime] of characterRuntimes.entries()) {
    if (!runtime.root.visible) continue;
    const { bones, meshes } = characterParts(runtime);
    if (bones.length === 0) continue;
    characterSphere(bones, world);
    for (const mesh of meshes) {
      if (mesh.frustumCulled) continue;
      saved.push({ mesh, sphere: mesh.boundingSphere });
      mesh.boundingSphere = localSphere(mesh, world);
      mesh.frustumCulled = true;
    }
  }
}

const swapped: Array<{ castFromCage(on: boolean): boolean }> = [];

/** The last shadow render's casters (perf report): meshes casting from their cage, character meshes given bounds. */
export const casterStats = { cages: 0, bounded: 0, subdivided: 0 };

/** Applies the profile's casters and culling for one shadow render; returns the function that undoes it. */
export function beginShadowCasters(profile: Readonly<QualityProfile>): () => void {
  casterStats.subdivided = 0;
  if (profile.shadowCasters === 'cage') {
    for (const mesh of subdivMeshes()) {
      if (mesh.level > 0) casterStats.subdivided++;
      if (mesh.castFromCage(true)) swapped.push(mesh);
    }
  }
  if (profile.shadowCulling) cullCharacters();
  casterStats.cages = swapped.length;
  casterStats.bounded = saved.length;
  return endShadowCasters;
}

function endShadowCasters(): void {
  for (const mesh of swapped) mesh.castFromCage(false);
  swapped.length = 0;
  for (const { mesh, sphere } of saved) {
    mesh.boundingSphere = sphere;
    mesh.frustumCulled = false;
  }
  saved.length = 0;
}

/** PERF2 probe: true when every subdivided mesh casts from its view (no cage caster shown outside a shadow pass). */
export function castersAreViews(): boolean {
  return swapped.length === 0 && saved.length === 0;
}

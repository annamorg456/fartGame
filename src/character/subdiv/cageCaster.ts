// The level-0 shadow caster of a subdivided mesh (PERF2, SPEC §45.2). The editor's shadow maps draw a character
// from its deformed cage instead of the subdivided view (16× fewer triangles than level 2), and without skinning
// again for every shadow render: the deform pass already wrote the skinned, morphed and soft-tissue cage into its
// level-0 texture, and the caster reads it like the smooth levels read theirs (an InstancedMesh, `ssRef` = vertex
// id, the subdivision patch of the shadow materials). The caster is hidden; the viewport's shadow pass shows it for
// the shadow renders only (src/viewport/shadows/casters.ts), so no other pass ever sees it. Renders keep the views.
import { BufferAttribute, BufferGeometry, InstancedMesh, type Material, type SkinnedMesh, type Texture } from 'three';
import type { BodyMask } from '../outfit/maskMaterial.ts';
import { setSubdivTextures, subdivShadowMaterials } from './subdivMaterial.ts';

const cages = new WeakMap<BufferGeometry, BufferGeometry>();

/**
 * The cage as a drawable geometry (shared per source geometry): the source's index and attributes (the same buffers,
 * no copy; morphs are left out since the pass texture is already deformed) plus `ssRef` = the vertex id.
 */
export function cageGeometry(source: BufferGeometry): BufferGeometry {
  const existing = cages.get(source);
  if (existing) return existing;
  const geometry = new BufferGeometry();
  geometry.name = `${source.name}:cage`;
  const index = source.getIndex();
  if (index) geometry.setIndex(index);
  for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
  const count = source.getAttribute('position').count;
  geometry.setAttribute('ssRef', new BufferAttribute(Float32Array.from({ length: count }, (_, i) => i), 1));
  cages.set(source, geometry);
  source.addEventListener('dispose', () => {
    cages.delete(source);
    geometry.dispose();
  });
  return geometry;
}

export class CageCaster {
  readonly mesh: InstancedMesh;
  private readonly shadow: ReturnType<typeof subdivShadowMaterials>;
  private ready = false;

  constructor(private readonly source: SkinnedMesh, mask: BodyMask | null, material: Material) {
    this.shadow = subdivShadowMaterials(mask);
    const mesh = new InstancedMesh(cageGeometry(source.geometry), material, 1);
    mesh.name = `${source.name}:cage`;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = source.castShadow;
    mesh.receiveShadow = false;
    mesh.customDepthMaterial = this.shadow.depth;
    mesh.customDistanceMaterial = this.shadow.distance;
    mesh.userData = { ssShadowProxy: true };
    mesh.raycast = () => undefined;
    source.add(mesh);
    mesh.updateWorldMatrix(false, false); // PERF4: culling bounds this frame are converted with it
    this.mesh = mesh;
  }

  /** After the deform pass: reads its level-0 texture; follows geometry and material swaps of the source. */
  update(position: Texture | null, normal: Texture | null, material: Material): void {
    const geometry = cageGeometry(this.source.geometry);
    if (this.mesh.geometry !== geometry) this.mesh.geometry = geometry;
    if (this.mesh.material !== material) this.mesh.material = material;
    setSubdivTextures([this.shadow.depth, this.shadow.distance], position, normal);
    this.ready = position !== null;
  }

  /** Shadow pass only: casts in place of the view (true) or hides again (false). False when nothing was drawn yet. */
  show(on: boolean): boolean {
    const cast = on && this.ready && this.source.castShadow;
    this.mesh.visible = cast;
    this.mesh.castShadow = this.source.castShadow;
    return cast;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.shadow.depth.dispose();
    this.shadow.distance.dispose();
  }
}

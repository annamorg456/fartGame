// Underlayer fabric (CLOTH1, SPEC §40.2): the generated sports top, briefs and boxers keep the material from their GLB
// (a plain color, not a garment look), so they get the fabric detail directly: the lycra weave at real-world scale,
// band and stitch shading from their rebuilt hems and the baked AO. The material is shared by every character using
// the body asset, so it is patched once.
import type { Material, Mesh } from 'three';
import { fabricAttributesOf, fabricUniforms, patchFabricDetail, setWeave, type WeaveLoader } from './fabricDetail.ts';
import { DEFAULT_UV_DENSITY, FABRIC_WEAVES } from './garmentLook.ts';

const patched = new WeakSet<Material>();

export function patchUnderlayerFabric(mesh: Mesh, weaves: WeaveLoader, uvDensity: number | undefined): void {
  const material = mesh.material as Material;
  if (patched.has(material)) return;
  patched.add(material);
  const attributes = fabricAttributesOf(mesh.geometry);
  const uniforms = fabricUniforms();
  patchFabricDetail(material, uniforms, attributes);
  const weave = FABRIC_WEAVES.lycra;
  void weaves(weave.weave).then((maps) => {
    if (maps) setWeave(uniforms, maps, uvDensity ?? DEFAULT_UV_DENSITY, weave.strength);
  }).catch((error: unknown) => console.warn('Could not load the underlayer weave', error));
}

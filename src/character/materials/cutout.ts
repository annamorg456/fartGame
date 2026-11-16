// Alpha cards (hair, beards, brows, lashes) are cut out, never blended (SPEC §5.6): GLTFLoader turns alphaMode BLEND
// into transparent + no depth write, which sorts badly. Alpha-to-coverage smooths the cut edges under MSAA.
import { DoubleSide, type MeshStandardMaterial } from 'three';

export const CARD_ALPHA_TEST = 0.18;

export function cutoutMaterial(material: MeshStandardMaterial): MeshStandardMaterial {
  const m = material.clone();
  Object.assign(m, { transparent: false, depthWrite: true, alphaTest: CARD_ALPHA_TEST, alphaToCoverage: true, side: DoubleSide });
  return m;
}

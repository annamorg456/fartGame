// Garments ship as separate GLBs with their own copy of the skeleton. At runtime they are re-bound to the
// character's skeleton by bone name, so joint offsets and animation drive body and clothes together.
import type { Skeleton, SkinnedMesh } from 'three';

export function bindGarmentToSkeleton(garment: SkinnedMesh, skeleton: Skeleton): void {
  const own = garment.skeleton.bones.map((b) => b.name);
  const sameOrder = own.length === skeleton.bones.length && own.every((name, i) => skeleton.bones[i]?.name === name);
  if (!sameOrder) {
    // The geometry is shared with the GLB cache (and other characters): remap a private copy.
    garment.geometry = garment.geometry.clone();
    const target = new Map(skeleton.bones.map((b, i) => [b.name, i]));
    const skinIndex = garment.geometry.getAttribute('skinIndex');
    for (let v = 0; v < skinIndex.count; v++) {
      for (let c = 0; c < skinIndex.itemSize; c++) {
        const name = own[skinIndex.getComponent(v, c)];
        const mapped = name === undefined ? undefined : target.get(name);
        if (mapped === undefined) throw new Error(`Garment bone "${name}" not in the character skeleton`);
        skinIndex.setComponent(v, c, mapped);
      }
    }
    skinIndex.needsUpdate = true;
  }
  garment.bind(skeleton, garment.bindMatrix);
}

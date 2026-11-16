// Floor snap (SPEC §11.1, B12): a ray straight down through the bottom center of a dragged prop's bounding box hits
// the room floor or a furniture top (three-mesh-bvh accelerated) and the prop lands on the highest surface it may
// reach (rules in support.ts). Characters are never a support; the dragged items themselves are skipped.
import { Box3, BufferGeometry, Mesh, type Object3D, Raycaster, SkinnedMesh, Vector3 } from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { useAssets } from '../../app/assets.ts';
import { ROOM_SELECTION } from '../../app/roomActions.ts';
import { rootOf } from '../objects.ts';
import { type SurfaceHit, supportHeight } from './support.ts';

let installed = false;

/** Patches three with the BVH raycast (once). Meshes without a bounds tree keep the stock raycast. */
export function installBvh(): void {
  if (installed) return;
  installed = true;
  BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
  BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
  Mesh.prototype.raycast = acceleratedRaycast;
}

const raycaster = new Raycaster();
const down = new Vector3(0, -1, 0);
const origin = new Vector3();
const normal = new Vector3();
const box = new Box3();

/** Assets hung on walls, ceilings or curtain rods keep their height: floor snap would pull them down. */
const NEVER_SNAPPED_TAGS = ['wall', 'ceiling', 'curtain'];

/** True when floor snap applies to an asset with these tags. */
export function assetFloorSnaps(tags: readonly string[]): boolean {
  return !NEVER_SNAPPED_TAGS.some((t) => tags.includes(t));
}

/** Every object a prop can rest on: the room shell and the visible props not being dragged. */
function supportTargets(exclude: ReadonlySet<Id>): Object3D[] {
  const out: Object3D[] = [];
  const room = rootOf(ROOM_SELECTION);
  if (room) out.push(room);
  for (const entity of Object.values(docs.store.getState().doc.entities)) {
    if (entity.kind !== 'prop' || !entity.visible || exclude.has(entity.id)) continue;
    const root = rootOf(entity.id);
    if (root) out.push(root);
  }
  for (const target of out) {
    target.traverse((o) => {
      if (o instanceof Mesh && !(o instanceof SkinnedMesh) && !o.geometry.boundsTree) o.geometry.computeBoundsTree();
    });
  }
  return out;
}

function visibleInScene(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** World bounding box of a dragged root (its current pose). */
export function worldBounds(root: Object3D, out = new Box3()): Box3 {
  root.updateWorldMatrix(true, true);
  return out.setFromObject(root);
}

/** Upward-facing surface heights along the vertical line through (x, z), from `fromY` down. */
function surfaceHits(x: number, z: number, fromY: number, targets: Object3D[]): SurfaceHit[] {
  origin.set(x, fromY + 0.01, z);
  raycaster.set(origin, down);
  raycaster.near = 0;
  raycaster.far = fromY + 100;
  raycaster.firstHitOnly = false;
  const hits: SurfaceHit[] = [];
  for (const hit of raycaster.intersectObjects(targets, true)) {
    if (!hit.face || hit.object.userData.noPick || !visibleInScene(hit.object)) continue;
    normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    hits.push({ y: hit.point.y, normalY: normal.y });
  }
  return hits;
}

/** Where the bottom of `root` lands (world Y), given the highest height it may reach. */
export function supportUnder(root: Object3D, maxY: number, exclude: ReadonlySet<Id>): { bottom: number; support: number } {
  worldBounds(root, box);
  if (box.isEmpty()) return { bottom: root.position.y, support: root.position.y };
  return { bottom: box.min.y, support: supportAt((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2, maxY, exclude) };
}

/** Height a bottom at (x, z) lands on, given the highest height it may reach. */
export function supportAt(x: number, z: number, maxY: number, exclude: ReadonlySet<Id>): number {
  return supportHeight(surfaceHits(x, z, maxY, supportTargets(exclude)), maxY);
}

/** True when floor snap applies to this entity (props that are not wall or ceiling mounted). */
export function floorSnaps(id: Id): boolean {
  const entity = docs.store.getState().doc.entities[id];
  if (entity?.kind !== 'prop' || entity.parentId) return false;
  return assetFloorSnaps(useAssets.getState().registry?.get(entity.assetId)?.tags ?? []);
}

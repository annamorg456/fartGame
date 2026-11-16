// Landing surfaces for a stack collapse (SPEC §29.7, S4): straight-down rays (three-mesh-bvh, like floor snap) over
// the room shell and the visible props, from just under the ceiling. The highest upward-facing hit is classified as
// floor, soft (inside a bed's or couch's footprint and no higher than its top: bodies may land there) or blocked (any
// other furniture: tables, shelves, lamps). Nothing hit = outside the room (null; the ground plane without a room).
// Characters are never surfaces.
import { Box3, Mesh, type Object3D, Raycaster, SkinnedMesh, Vector3 } from 'three';
import { isBed, isCouch } from '../../app/blanketActions.ts';
import { ROOM_SELECTION } from '../../app/roomActions.ts';
import { docs } from '../../document/store.ts';
import type { SurfaceQuery } from '../../stacking/collapsePlan.ts';
import { MIN_UP_NORMAL } from './support.ts';
import { installBvh } from './floorSnap.ts';
import { rootOf } from '../objects.ts';

/** Below this height a surface is the floor (rugs, thresholds). */
const FLOOR_MAX = 0.06;
/** Beds and couches higher than this are not landed on (bunk tops, high backs). */
const SOFT_MAX = 1.0;

const raycaster = new Raycaster();
const down = new Vector3(0, -1, 0);
const origin = new Vector3();
const normal = new Vector3();

function visibleInScene(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** A surface query over the current scene (build it once per plan: it collects the targets and soft footprints). */
export function landingSurfaceQuery(fromY: number): SurfaceQuery {
  installBvh();
  const targets: Object3D[] = [];
  const soft: Box3[] = [];
  const room = rootOf(ROOM_SELECTION);
  if (room) targets.push(room);
  for (const entity of Object.values(docs.store.getState().doc.entities)) {
    if (entity.kind !== 'prop' || !entity.visible) continue;
    const root = rootOf(entity.id);
    if (!root) continue;
    targets.push(root);
    if (isBed(entity) || isCouch(entity)) {
      root.updateWorldMatrix(true, true);
      soft.push(new Box3().setFromObject(root));
    }
  }
  for (const target of targets) {
    target.traverse((o) => {
      if (o instanceof Mesh && !(o instanceof SkinnedMesh) && !o.geometry.boundsTree) o.geometry.computeBoundsTree();
    });
  }
  return (x, z) => {
    origin.set(x, fromY, z);
    raycaster.set(origin, down);
    raycaster.near = 0;
    raycaster.far = fromY + 1;
    raycaster.firstHitOnly = false;
    let best = -Infinity;
    for (const hit of raycaster.intersectObjects(targets, true)) {
      if (!hit.face || hit.object.userData.noPick || !visibleInScene(hit.object)) continue;
      normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (normal.y >= MIN_UP_NORMAL && hit.point.y > best) best = hit.point.y;
    }
    // Without a room shell the ground plane is the floor everywhere.
    if (!Number.isFinite(best)) return room ? null : { y: 0, kind: 'floor' };
    if (best < FLOOR_MAX) return { y: Math.max(0, best), kind: 'floor' };
    const onSoft = best <= SOFT_MAX && soft.some((b) => x > b.min.x + 0.02 && x < b.max.x - 0.02 && z > b.min.z + 0.02 && z < b.max.z - 0.02
      && best <= b.max.y + 0.02);
    return { y: best, kind: onSoft ? 'soft' : 'blocked' };
  };
}

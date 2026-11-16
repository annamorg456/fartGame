// Furniture as solids for the gas mask hose (follow-up #32). A hose point inside a prop mesh (the nearest surface,
// found with the mesh's BVH, faces away from it) goes up onto the top surface above it, so the hose drapes over seats,
// armrests and backrests instead of threading through them or out through their undersides; a point outside but
// closer than the tube radius moves out to the radius. Sides, backrests and cushions count, not only the tops the
// downward support ray finds. Only meshes whose world box meets the hose's reach are tested.
import {
  Box3, type BufferGeometry, type Intersection, Matrix3, type Matrix4, Mesh, type Object3D, Raycaster, SkinnedMesh, Triangle, Vector3,
} from 'three';
import type { HitPointInfo } from 'three-mesh-bvh';
import { bvhOf } from '../../interaction/contacts/meshContact.ts';
import type { Vec3 } from '../../interaction/pranks/gasMask/model.ts';

export type SolidPush = (p: Vec3, radius: number) => Vec3;

interface Solid {
  mesh: Mesh;
  box: Box3;
  inverse: Matrix4;
  normalMatrix: Matrix3;
}

/** Farther than this from every surface counts as outside (deeper points are left alone). */
const MAX_DEPTH = 0.6;

const local = new Vector3();
const world = new Vector3();
const normal = new Vector3();
const tri = new Triangle();
const hit: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
const rootBox = new Box3();
const ray = new Raycaster();
const DOWN = new Vector3(0, -1, 0);
const hits: Intersection[] = [];

/** Height of the mesh's top surface above (x, z), or null. */
function topAbove(mesh: Mesh, box: Box3, x: number, z: number, y: number): number | null {
  ray.set(new Vector3(x, box.max.y + 0.05, z), DOWN);
  ray.near = 0;
  ray.far = box.max.y + 0.05 - y;
  ray.firstHitOnly = true;
  hits.length = 0;
  mesh.raycast(ray, hits);
  const top = hits.length ? Math.max(...hits.map((h) => h.point.y)) : null;
  return top !== null && top > y ? top : null;
}

function faceNormal(geometry: BufferGeometry, face: number, out: Vector3): Vector3 {
  const index = geometry.index;
  const position = geometry.getAttribute('position');
  const i = face * 3;
  const [a, b, c] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
  return tri.setFromAttributeAndIndices(position, a, b, c).getNormal(out);
}

/** A pusher over the meshes under `roots` that meet `reach` (world), or null when none do. */
export function solidPusher(roots: readonly Object3D[], reach: Box3): SolidPush | null {
  const solids: Solid[] = [];
  for (const root of roots) {
    if (!rootBox.setFromObject(root).intersectsBox(reach)) continue;
    root.traverse((o) => {
      if (!(o instanceof Mesh) || o instanceof SkinnedMesh || !o.visible || o.userData.noPick) return;
      const box = new Box3().setFromObject(o);
      if (!box.intersectsBox(reach)) return;
      solids.push({ mesh: o, box, inverse: o.matrixWorld.clone().invert(), normalMatrix: new Matrix3().getNormalMatrix(o.matrixWorld) });
    });
  }
  if (!solids.length) return null;
  return (p, radius) => {
    let out = p;
    for (const s of solids) {
      world.set(out[0], out[1], out[2]);
      if (!s.box.containsPoint(world) && s.box.distanceToPoint(world) > radius) continue;
      local.copy(world).applyMatrix4(s.inverse);
      const found = bvhOf(s.mesh).closestPointToPoint(local, hit, 0, MAX_DEPTH);
      if (!found) continue;
      const closest = found.point.applyMatrix4(s.mesh.matrixWorld);
      faceNormal(s.mesh.geometry, found.faceIndex, normal).applyMatrix3(s.normalMatrix).normalize();
      const offset = world.clone().sub(closest);
      const inside = offset.dot(normal) < 0;
      const dist = offset.length();
      if (!inside && dist >= radius) continue;
      if (inside) {
        // Up onto the surface above; out along the face normal only where there is none.
        const top = topAbove(s.mesh, s.box, world.x, world.z, world.y);
        out = top !== null
          ? [world.x, top + radius, world.z]
          : [closest.x + normal.x * radius, closest.y + normal.y * radius, closest.z + normal.z * radius];
        continue;
      }
      // Outside but too close: out along the offset (smooth around edges).
      offset.divideScalar(Math.max(dist, 1e-6));
      out = [closest.x + offset.x * radius, closest.y + offset.y * radius, closest.z + offset.z * radius];
    }
    return out;
  };
}

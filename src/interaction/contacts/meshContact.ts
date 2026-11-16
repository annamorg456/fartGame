// Contact proxies against furniture, props and the room (SPEC §41, CLIP1): the deepest triangle within a proxy's
// radius found with a three-mesh-bvh shapecast, as a penetration (depth, normal, point, along) like shapes.ts. When the
// axis crosses a triangle the face normal is used. A proxy whose axis lies entirely inside a closed mesh, further than
// its radius from every triangle, is not found (SPEC §41 limits). three.js + three-mesh-bvh, no React.
import { Box3, Line3, Matrix4, type Mesh, Vector3 } from 'three';
import { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { Penetration, Segment } from './shapes.ts';

const bvhCache = new WeakMap<object, MeshBVH>();

/** The mesh's BVH (its own bounds tree, else a cached one). */
export function bvhOf(mesh: Mesh): MeshBVH {
  const geometry = mesh.geometry;
  const own = (geometry as { boundsTree?: MeshBVH }).boundsTree;
  if (own) return own;
  let bvh = bvhCache.get(geometry);
  if (!bvh) {
    bvh = new MeshBVH(geometry);
    bvhCache.set(geometry, bvh);
  }
  return bvh;
}

const tri = new ExtendedTriangle();
const segment = new Line3();
const inverse = new Matrix4();
const box = new Box3();
const onTri = new Vector3();
const onSeg = new Vector3();
const face = new Vector3();
const axis = new Vector3();

/** The deepest penetration of a proxy (world) into a mesh (any transform), or null when it does not touch it. */
export function segmentVsMesh(p: Segment, mesh: Mesh): Penetration | null {
  if (p.radius <= 0) return null;
  const world = mesh.matrixWorld;
  inverse.copy(world).invert();
  segment.start.set(...p.a);
  segment.end.set(...p.b);
  axis.subVectors(segment.end, segment.start);
  const axisLen2 = axis.lengthSq();
  box.makeEmpty().expandByPoint(segment.start).expandByPoint(segment.end).expandByScalar(p.radius).applyMatrix4(inverse);
  const found: { best: Penetration | null } = { best: null };
  bvhOf(mesh).shapecast({
    intersectsBounds: (bounds) => bounds.intersectsBox(box),
    intersectsTriangle: (triangle) => {
      tri.a.copy(triangle.a).applyMatrix4(world);
      tri.b.copy(triangle.b).applyMatrix4(world);
      tri.c.copy(triangle.c).applyMatrix4(world);
      tri.needsUpdate = true;
      const dist = tri.closestPointToSegment(segment, onTri, onSeg);
      const depth = p.radius - dist;
      if (depth <= 0 || (found.best && depth <= found.best.depth)) return false;
      let n: Vector3;
      if (dist > 1e-5) {
        n = face.subVectors(onSeg, onTri).divideScalar(dist);
      } else {
        tri.getNormal(face);
        n = face;
      }
      const along = axisLen2 > 1e-12 ? Math.min(1, Math.max(0, onSeg.clone().sub(segment.start).dot(axis) / axisLen2)) : 0;
      found.best = {
        depth,
        normal: [n.x, n.y, n.z],
        point: [onSeg.x - n.x * p.radius, onSeg.y - n.y * p.radius, onSeg.z - n.z * p.radius],
        along,
      };
      return false;
    },
  });
  return found.best;
}

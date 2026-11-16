// What is under a foot (SPEC §43.2, QR2 ground fit): straight-down rays (three-mesh-bvh) against the room shell and
// the visible props (rugs, the bed, steps, tables), or against a character's proxy capsules when the foot stands on
// someone's back. Hits are cached per point (1 cm grid) until the document changes, so a still scene casts once and
// scrubbing and rendering see the same surfaces. The normal comes back in the world frame. No React.
import { type Mesh, type Object3D, Raycaster, Vector3 } from 'three';
import { ROOM_SELECTION } from '../../app/roomActions.ts';
import type { Capsule } from '../../character/proxy/capsules.ts';
import { docs } from '../../document/store.ts';
import type { SceneDoc } from '../../document/types.ts';
import { installBvh } from '../floorSnap/floorSnap.ts';
import { rootOf } from '../objects.ts';

export interface WorldHit {
  y: number;
  normal: [number, number, number];
}

const raycaster = new Raycaster();
const down = new Vector3(0, -1, 0);
const origin = new Vector3();
const normal = new Vector3();
const meshCache = new WeakMap<Object3D, { count: number; meshes: Mesh[] }>();

let scene: { doc: SceneDoc | null; meshes: Mesh[]; hits: Map<string, WorldHit | null> } = { doc: null, meshes: [], hits: new Map() };

function meshesOf(root: Object3D): Mesh[] {
  let count = 0;
  root.traverse(() => {
    count++;
  });
  const cached = meshCache.get(root);
  if (cached && cached.count === count) return cached.meshes;
  const meshes: Mesh[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.visible || mesh.userData.noPick) return;
    if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) return;
    if (!mesh.geometry.boundsTree) mesh.geometry.computeBoundsTree();
    meshes.push(mesh);
  });
  meshCache.set(root, { count, meshes });
  return meshes;
}

/** The scene's static meshes (room and visible props), re-collected when the document changes. */
function sceneMeshes(): typeof scene {
  const doc = docs.store.getState().doc;
  if (scene.doc === doc) return scene;
  installBvh();
  const meshes: Mesh[] = [];
  const room = rootOf(ROOM_SELECTION);
  if (room) meshes.push(...meshesOf(room));
  for (const entity of Object.values(doc.entities)) {
    if (entity.kind !== 'prop' || !entity.visible) continue;
    const root = rootOf(entity.id);
    if (root) meshes.push(...meshesOf(root));
  }
  scene = { doc, meshes, hits: new Map() };
  return scene;
}

const q = (v: number): number => Math.round(v * 100);

/** The highest upward-facing surface under (x, z) between fromY and fromY − depth (the floor plane y = 0 included). */
export function groundAt(x: number, z: number, fromY: number, depth: number): WorldHit | null {
  const s = sceneMeshes();
  const key = `${q(x)}|${q(z)}|${q(fromY)}|${q(depth)}`;
  const cached = s.hits.get(key);
  if (cached !== undefined) return cached;
  origin.set(x, fromY, z);
  raycaster.set(origin, down);
  raycaster.near = 0;
  raycaster.far = depth;
  raycaster.firstHitOnly = true;
  let best: WorldHit | null = null;
  for (const hit of raycaster.intersectObjects(s.meshes, false)) {
    if (!hit.face) continue;
    normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
    if (normal.y < 0.3) continue;
    if (!best || hit.point.y > best.y) best = { y: hit.point.y, normal: [normal.x, normal.y, normal.z] };
  }
  if (!best && fromY >= 0 && fromY - depth <= 0) best = { y: 0, normal: [0, 1, 0] };
  if (s.hits.size > 4096) s.hits.clear();
  s.hits.set(key, best);
  return best;
}

/** The top of a set of capsules under (x, z) (someone's back), with its normal; null when the point misses them. */
export function capsuleTopAt(capsules: readonly Capsule[], x: number, z: number, below: number): WorldHit | null {
  let best: WorldHit | null = null;
  for (const c of capsules) {
    const ax = c.a[0];
    const az = c.a[2];
    const dx = c.b[0] - ax;
    const dz = c.b[2] - az;
    const l2 = dx * dx + dz * dz;
    const u = l2 > 1e-9 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    const px = ax + dx * u;
    const pz = az + dz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d >= c.radius) continue;
    const cy = c.a[1] + (c.b[1] - c.a[1]) * u;
    const y = cy + Math.sqrt(c.radius * c.radius - d * d);
    if (y > below || (best && y <= best.y)) continue;
    const n: [number, number, number] = [x - px, y - cy, z - pz];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    best = { y, normal: [n[0] / len, n[1] / len, n[2] / len] };
  }
  return best;
}

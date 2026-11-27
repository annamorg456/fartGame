// What the free-roam camera may not pass through (docs/GAME_PLAN.md §10): the house shell (walls, window frames and
// glass, ceilings; not the floors or the outside views) and the big furniture, raycast with three-mesh-bvh (the bounds
// trees are built once per geometry, `indirect` so the draw order of the meshes never changes).
import { type Mesh, type Object3D, Raycaster, Vector3 } from 'three';
import { ROOM_SELECTION } from '../../app/roomActions.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import type { SceneDoc } from '../../document/types.ts';
import { rootOf } from '../../viewport/objects.ts';

const raycaster = new Raycaster();
const dir = new Vector3();
let cache: { key: string; meshes: Mesh[]; at: number } | null = null;
/**
 * The cache is rebuilt at least this often (ms), and at once when one of its meshes has left the scene: the key misses
 * meshes rebuilt or shown with the same counts (seen: after the sessions and the night's light set, the game room's
 * south wall was not in it and the lens went through the wall).
 */
const REFRESH_MS = 1500;

function isMesh(o: Object3D): o is Mesh {
  return (o as Mesh).isMesh === true;
}

function tagged(o: Object3D, key: string): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (p.userData[key]) return true;
  return false;
}

function withTree(mesh: Mesh): Mesh {
  const g = mesh.geometry as Mesh['geometry'] & { boundsTree?: unknown; computeBoundsTree?: (o?: { indirect?: boolean }) => void };
  if (!g.boundsTree && g.computeBoundsTree && g.index !== null) g.computeBoundsTree({ indirect: true });
  return mesh;
}

/** Big furniture the lens should stay in front of (taller and wider than this, metres). */
const BIG = 0.8;

function gather(doc: SceneDoc, registry: AssetRegistry): Mesh[] {
  const out: Mesh[] = [];
  rootOf(ROOM_SELECTION)?.traverse((o) => {
    if (isMesh(o) && o.visible && !tagged(o, 'ssFloor') && !tagged(o, 'ssBackdrop')) out.push(withTree(o));
  });
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop') continue;
    const size = registry.get(e.assetId)?.dimensions;
    if (!size || size[1] < BIG || Math.max(size[0], size[2]) < BIG * 0.5) continue;
    rootOf(id)?.traverse((o) => {
      if (isMesh(o)) out.push(withTree(o));
    });
  }
  return out;
}

/** The meshes for the current document (rebuilt when the document's room or props change, after a load, and often). */
function meshes(doc: SceneDoc, registry: AssetRegistry): Mesh[] {
  const key = `${doc.room?.assetId ?? ''}:${doc.order.length}:${rootOf(ROOM_SELECTION)?.children.length ?? 0}`;
  const now = performance.now();
  const stale = !cache || cache.key !== key || cache.meshes.length === 0 || now - cache.at > REFRESH_MS || cache.meshes.some((m) => !m.parent);
  if (stale) cache = { key, meshes: gather(doc, registry), at: now };
  return cache!.meshes;
}

/** Drops the cached meshes (a new document or a room that finished streaming in). */
export function resetCollide(): void {
  cache = null;
}

/** How far from `from` toward `to` the way is clear (the full distance when nothing is hit). */
export function clearDistance(doc: SceneDoc, registry: AssetRegistry, from: Vector3, to: Vector3): number {
  dir.subVectors(to, from);
  const far = dir.length();
  if (far < 1e-4) return far;
  dir.divideScalar(far);
  raycaster.set(from, dir);
  raycaster.near = 0;
  raycaster.far = far;
  raycaster.firstHitOnly = true;
  const hits = raycaster.intersectObjects(meshes(doc, registry), false);
  return hits[0]?.distance ?? far;
}

declare module 'three' {
  interface Raycaster {
    firstHitOnly?: boolean;
  }
}

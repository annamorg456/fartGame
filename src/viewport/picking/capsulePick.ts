// Picking characters by their body proxy capsules (PERF8, SPEC §45.8). R3F raycasts every object with a handler on
// pointer down, up and click; a character's skinned, morphed meshes cost 10–25 ms per CPU raycast. The character
// group's raycast answers for the whole character from its proxy capsules (one hit on the group, so its handlers
// fire) and stops three from descending into the meshes. Only the viewport's event raycaster takes this path; every
// other raycaster (point picking, floor snap, attach and fit probes) still hits the exact surfaces. Picking never
// runs in renders.
import { type Intersection, type Object3D, type Raycaster, Vector3 } from 'three';
import type { Capsule } from '../../character/proxy/capsules.ts';
import { rayCapsules } from '../../character/proxy/rayCapsule.ts';

/** Forgiving margin around the body (clothes and hair just outside the capsules). */
export const PICK_MARGIN = 0.04;

const eventRaycasters = new WeakSet<Raycaster>();
const origin: [number, number, number] = [0, 0, 0];
const dir: [number, number, number] = [0, 0, 0];

/** Marks the viewport's event raycaster (R3F state.raycaster): it picks characters by capsules. */
export function markEventRaycaster(raycaster: Raycaster): void {
  eventRaycasters.add(raycaster);
}

/** Last picking cost (ms) and count, for the perf HUD and benches. */
export const pickStats = { lastMs: 0, count: 0 };

/**
 * A raycast for a character's root group: capsules for the event raycaster (no descent into the meshes), the stock
 * behaviour (descend into the exact meshes) for every other raycaster or while no capsules are known.
 */
export function capsuleRaycast(capsules: () => readonly Capsule[] | null) {
  return function raycast(this: Object3D, raycaster: Raycaster, intersects: Intersection[]): boolean | void {
    if (!eventRaycasters.has(raycaster)) return;
    const list = capsules();
    if (!list || list.length === 0) return;
    const start = performance.now();
    const ray = raycaster.ray;
    origin[0] = ray.origin.x; origin[1] = ray.origin.y; origin[2] = ray.origin.z;
    dir[0] = ray.direction.x; dir[1] = ray.direction.y; dir[2] = ray.direction.z;
    const t = rayCapsules(origin, dir, list, PICK_MARGIN);
    if (t !== null && t >= raycaster.near && t <= raycaster.far) {
      intersects.push({ distance: t, point: ray.at(t, new Vector3()), object: this });
    }
    pickStats.lastMs = performance.now() - start;
    pickStats.count += 1;
    return false;
  };
}

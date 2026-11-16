// Runtime lookups shared by viewport components: entity id → root Object3D (for focus framing), and the
// state of the active gizmo (so clicks on the gizmo do not count as "clicked empty space").
import { type Camera, Euler, type Object3D, type Quaternion, type Vector3 } from 'three';
import type { Id, Transform, Vec3 } from '../document/types.ts';

const roots = new Map<Id, Object3D>();

export function registerRoot(id: Id, object: Object3D | null): void {
  if (object) roots.set(id, object);
  else roots.delete(id);
}

export function rootOf(id: Id): Object3D | undefined {
  return roots.get(id);
}

export function allRoots(): Object3D[] {
  return [...roots.values()];
}

/** True while the pointer is over a gizmo handle or a gizmo drag is running. */
export const gizmo = { hot: false };

/** The editor view saved while the viewport looks through a scene camera (C1). */
export interface SavedView {
  position: Vector3;
  quaternion: Quaternion;
  fov: number;
  near: number;
  far: number;
  target: Vector3 | null;
}

/**
 * The viewport camera (set every frame), for actions that face the camera (detach, attach facing; SPEC §33.2).
 * C1: while looking through a scene camera, `editorView` holds the editor view to return to ("Set camera to current
 * view" uses it).
 */
export const viewState: { camera: Camera | null; editorView: SavedView | null } = { camera: null, editorView: null };

const DEG = Math.PI / 180;
const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

export function applyTransform(object: Object3D, t: Transform): void {
  object.position.set(...t.position);
  object.rotation.set(t.rotationDeg[0] * DEG, t.rotationDeg[1] * DEG, t.rotationDeg[2] * DEG, 'XYZ');
  object.scale.set(...t.scale);
}

/** Reads an object's local transform back into document units (meters, degrees), rounded for clean files. */
export function readTransform(object: Object3D): Transform {
  const e = new Euler().copy(object.rotation);
  e.reorder('XYZ');
  const position: Vec3 = [round(object.position.x, 4), round(object.position.y, 4), round(object.position.z, 4)];
  const rotationDeg: Vec3 = [round(e.x / DEG, 2), round(e.y / DEG, 2), round(e.z / DEG, 2)];
  const scale: Vec3 = [round(object.scale.x, 4), round(object.scale.y, 4), round(object.scale.z, 4)];
  return { position, rotationDeg, scale };
}

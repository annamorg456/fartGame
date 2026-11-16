// Soft furniture pieces in the live scene (SPEC §43.8, QR8). A prop with soft regions gets, per soft mesh, a
// tessellated copy of its geometry (prepared once per asset and mesh: regions.ts masks, tessellate.ts) whose positions
// and normals the driver rewrites when bodies press on it (deform.ts). Raycasts keep seeing the rest surface: the copy's
// bounds tree is a BVH of the undeformed tessellated mesh, so the Fit layer's support rays, CLIP1's contact scan and
// ground rays measure the same thing every frame (no feedback from the dent into the pose). Switching a piece off puts
// the original geometry back. No React.
import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, Matrix4, type Mesh, type Object3D, Quaternion, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Id } from '../../document/types.ts';
import { deformSoftMesh, type SoftDeformState, softDeformState, type SoftMeshData, softMeshData, type SoftPrimitive } from '../../rooms/soft/deform.ts';
import { regionApplies, regionEdge, regionMask, regionOverlaps, type SoftProfile, type Vec3, vertexSoftness } from '../../rooms/soft/regions.ts';
import { type MeshArrays, type MeshAttribute, tessellate } from '../../rooms/soft/tessellate.ts';

interface Prepared {
  arrays: MeshArrays;
  data: SoftMeshData;
  bvh: MeshBVH;
  /** Mesh-space bounds of the soft vertices. */
  box: Box3;
}

interface SoftMeshEntry {
  mesh: Mesh;
  original: BufferGeometry;
  geometry: BufferGeometry;
  prepared: Prepared;
  state: SoftDeformState;
  positions: Float32Array;
  normals: Float32Array;
  /** Primitives of the last deformation (mesh space, flattened), to skip unchanged frames. */
  last: Float32Array;
}

export interface SoftPiece {
  id: Id;
  assetId: string;
  model: Object3D;
  profile: SoftProfile;
  meshes: SoftMeshEntry[];
  /** Model-space bounds of the soft parts. */
  box: Box3;
}

const cache = new WeakMap<BufferGeometry, Map<string, Prepared | null>>();
const pieces = new Map<Id, SoftPiece>();

/** Every registered soft piece (the driver walks them). */
export const softPieces = (): ReadonlyMap<Id, SoftPiece> => pieces;

function readAttribute(geometry: BufferGeometry, name: string): MeshAttribute | null {
  const attr = geometry.getAttribute(name);
  if (!attr) return null;
  const size = attr.itemSize;
  const out = new Float32Array(attr.count * size);
  for (let i = 0; i < attr.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = attr.getComponent(i, k);
  return { name, array: out, itemSize: size, unit: name === 'normal' };
}

const P = new Vector3();

function toModel(m: Matrix4, p: Vec3): Vec3 {
  P.set(p[0], p[1], p[2]).applyMatrix4(m);
  return [P.x, P.y, P.z];
}

/** Tessellates and masks one mesh for a profile (null when no soft region touches it). */
function prepare(geometry: BufferGeometry, material: string, meshToModel: Matrix4, profile: SoftProfile): Prepared | null {
  const regions = profile.regions.filter((r) => regionApplies(r, material));
  const position = readAttribute(geometry, 'position');
  const normal = readAttribute(geometry, 'normal');
  if (regions.length === 0 || !position || !normal) return null;
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!.clone().applyMatrix4(meshToModel);
  const lo: Vec3 = [bounds.min.x, bounds.min.y, bounds.min.z];
  const hi: Vec3 = [bounds.max.x, bounds.max.y, bounds.max.z];
  if (!regions.some((r) => regionOverlaps(r, lo, hi))) return null;
  const attributes: MeshAttribute[] = [normal];
  for (const name of Object.keys(geometry.attributes)) {
    if (name === 'position' || name === 'normal' || name === 'tangent') continue;
    const attr = readAttribute(geometry, name);
    if (attr) attributes.push(attr);
  }
  const index = geometry.index
    ? Uint32Array.from({ length: geometry.index.count }, (_, i) => geometry.index!.getX(i))
    : Uint32Array.from({ length: position.array.length / 3 }, (_, i) => i);
  const rule = (a: Vec3, b: Vec3, c: Vec3): number => {
    const pa = toModel(meshToModel, a);
    const pb = toModel(meshToModel, b);
    const pc = toModel(meshToModel, c);
    const samples: Vec3[] = [pa, pb, pc, [(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3]];
    const tlo: Vec3 = [Math.min(pa[0], pb[0], pc[0]), Math.min(pa[1], pb[1], pc[1]), Math.min(pa[2], pb[2], pc[2])];
    const thi: Vec3 = [Math.max(pa[0], pb[0], pc[0]), Math.max(pa[1], pb[1], pc[1]), Math.max(pa[2], pb[2], pc[2])];
    let edge = 0;
    for (const r of regions) {
      const e = regionEdge(r);
      if (!(e > 0) || !regionOverlaps(r, tlo, thi)) continue;
      if (!samples.some((s) => regionMask(r, s) > 0.001)) continue;
      edge = edge > 0 ? Math.min(edge, e) : e;
    }
    return edge;
  };
  const arrays = tessellate({ position: position.array, attributes, index }, rule);
  const count = arrays.position.length / 3;
  const limit = new Float32Array(count);
  const soft = new Float32Array(count);
  const box = new Box3();
  for (let i = 0; i < count; i++) {
    const p = toModel(meshToModel, [arrays.position[i * 3]!, arrays.position[i * 3 + 1]!, arrays.position[i * 3 + 2]!]);
    const v = vertexSoftness(profile, material, p);
    limit[i] = v.limit;
    soft[i] = v.soft;
    if (v.limit > 0) box.expandByPoint(P.set(arrays.position[i * 3]!, arrays.position[i * 3 + 1]!, arrays.position[i * 3 + 2]!));
  }
  if (box.isEmpty()) return null;
  const normals = arrays.attributes[0]!.array;
  const data = softMeshData(arrays.position, normals, limit, soft);
  // The rest surface for raycasts (MeshBVH reorders its geometry's index: a copy of its own).
  const rest = new BufferGeometry();
  rest.setAttribute('position', new BufferAttribute(arrays.position.slice(), 3));
  rest.setAttribute('normal', new BufferAttribute(normals.slice(), 3));
  const uv = arrays.attributes.find((a) => a.name === 'uv');
  if (uv) rest.setAttribute('uv', new BufferAttribute(uv.array.slice(), 2));
  rest.setIndex(new BufferAttribute(arrays.index.slice(), 1));
  const bvh = new MeshBVH(rest);
  return { arrays, data, bvh, box };
}

function preparedFor(mesh: Mesh, assetId: string, meshToModel: Matrix4, profile: SoftProfile): Prepared | null {
  const material = Array.isArray(mesh.material) ? null : mesh.material.name;
  if (material === null) return null;
  let byKey = cache.get(mesh.geometry);
  if (!byKey) cache.set(mesh.geometry, (byKey = new Map()));
  const key = `${assetId}|${material}|${meshToModel.elements.map((v) => v.toFixed(4)).join(',')}`;
  if (byKey.has(key)) return byKey.get(key) ?? null;
  const prepared = prepare(mesh.geometry, material, meshToModel, profile);
  byKey.set(key, prepared);
  return prepared;
}

function instanceGeometry(p: Prepared, original: BufferGeometry): { geometry: BufferGeometry; positions: Float32Array; normals: Float32Array } {
  const geometry = new BufferGeometry();
  const positions = p.arrays.position.slice();
  const normals = p.arrays.attributes[0]!.array.slice();
  geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage));
  for (const a of p.arrays.attributes.slice(1)) geometry.setAttribute(a.name, new BufferAttribute(a.array.slice(), a.itemSize));
  geometry.setIndex(new BufferAttribute(p.arrays.index.slice(), 1));
  geometry.name = `${original.name || 'soft'}:soft`;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  // Bulges stay within a few cm: room for them in the culling bounds.
  geometry.boundingSphere!.radius += 0.05;
  (geometry as BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = p.bvh;
  geometry.userData.ssSoft = true;
  return { geometry, positions, normals };
}

const modelInverse = new Matrix4();
const meshToModel = new Matrix4();

/** Swaps the soft meshes of a prop model for deformable copies (idempotent). */
export function registerSoftPiece(id: Id, model: Object3D, assetId: string, profile: SoftProfile): void {
  const existing = pieces.get(id);
  if (existing && existing.model === model && existing.assetId === assetId) return;
  if (existing) unregisterSoftPiece(id);
  model.updateWorldMatrix(true, true);
  modelInverse.copy(model.matrixWorld).invert();
  const meshes: SoftMeshEntry[] = [];
  const box = new Box3();
  model.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || (object as { isSkinnedMesh?: boolean }).isSkinnedMesh) return;
    meshToModel.multiplyMatrices(modelInverse, mesh.matrixWorld);
    const prepared = preparedFor(mesh, assetId, meshToModel, profile);
    if (!prepared) return;
    const original = mesh.geometry;
    const { geometry, positions, normals } = instanceGeometry(prepared, original);
    mesh.geometry = geometry;
    meshes.push({ mesh, original, geometry, prepared, state: softDeformState(positions.length / 3), positions, normals, last: new Float32Array(0) });
    box.union(prepared.box.clone().applyMatrix4(meshToModel));
  });
  if (meshes.length) pieces.set(id, { id, assetId, model, profile, meshes, box });
}

/** Puts the original geometry back on a prop's soft meshes. */
export function unregisterSoftPiece(id: Id): void {
  const piece = pieces.get(id);
  if (!piece) return;
  for (const entry of piece.meshes) {
    if (entry.mesh.geometry === entry.geometry) entry.mesh.geometry = entry.original;
    // The rest BVH is shared with the other instances: detach it before the copy is disposed.
    delete (entry.geometry as BufferGeometry & { boundsTree?: MeshBVH }).boundsTree;
    entry.geometry.dispose();
  }
  pieces.delete(id);
}

const inverse = new Matrix4();
const A = new Vector3();
const B = new Vector3();
const scaleV = new Vector3();
const Q = new Quaternion();

/**
 * Deforms a piece's meshes by world-space primitives (`amount`: the prop's setting). Meshes whose primitives are exactly
 * those of the last frame are left alone. Returns the number of vertices moved.
 */
export function deformPiece(piece: SoftPiece, world: readonly SoftPrimitive[], amount: number): number {
  let moved = 0;
  for (const entry of piece.meshes) {
    const mesh = entry.mesh;
    if (mesh.geometry !== entry.geometry) continue;
    mesh.updateWorldMatrix(true, false);
    inverse.copy(mesh.matrixWorld).invert();
    mesh.matrixWorld.decompose(A, Q, scaleV);
    const s = (Math.abs(scaleV.x) + Math.abs(scaleV.y) + Math.abs(scaleV.z)) / 3 || 1;
    const local: SoftPrimitive[] = [];
    const box = entry.prepared.box;
    for (const p of world) {
      A.set(...p.a).applyMatrix4(inverse);
      B.set(...p.b).applyMatrix4(inverse);
      const r = p.radius / s;
      // Only primitives near the soft vertices (radius + the bulge ring).
      const reach = r + 0.25;
      if (Math.max(A.x, B.x) < box.min.x - reach || Math.min(A.x, B.x) > box.max.x + reach) continue;
      if (Math.max(A.y, B.y) < box.min.y - reach || Math.min(A.y, B.y) > box.max.y + reach) continue;
      if (Math.max(A.z, B.z) < box.min.z - reach || Math.min(A.z, B.z) > box.max.z + reach) continue;
      local.push({ a: [A.x, A.y, A.z], b: [B.x, B.y, B.z], radius: r, amount: p.amount });
    }
    const key = new Float32Array(local.length * 8 + 1);
    key[0] = amount;
    local.forEach((p, k) => key.set([...p.a, ...p.b, p.radius, p.amount], 1 + k * 8));
    if (sameKey(key, entry.last)) continue;
    entry.last = key;
    moved += deformSoftMesh(entry.prepared.data, local, amount, entry.positions, entry.normals, entry.state);
    const position = entry.geometry.getAttribute('position') as BufferAttribute;
    const normal = entry.geometry.getAttribute('normal') as BufferAttribute;
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }
  return moved;
}

/** Exactly equal primitive keys (a skipped frame must look exactly like a recomputed one: renders match the editor). */
function sameKey(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** World bounds of a piece's soft parts (for picking the bodies near it). */
export function pieceWorldBox(piece: SoftPiece, out = new Box3()): Box3 {
  piece.model.updateWorldMatrix(true, false);
  return out.copy(piece.box).applyMatrix4(piece.model.matrixWorld);
}

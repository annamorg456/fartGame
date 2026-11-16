// Gathers the seat-point inputs (seatPoints.ts) from a posed character runtime: the clip's seat point (bone + offset),
// the pelvis joint and the contact marker vertices (`_marker` bitmask attribute, SPEC §8.3), skinned and morphed on
// the CPU, plus (follow-up #44) the lowest points of the whole body and of the trunk and the neck joint. Everything is
// returned in the space of `root`'s parent (the entity root the attachment places).
// three.js only, no React. Callers pose the skeleton first (clip time 0) and cache the result.
import { type BufferGeometry, Matrix4, type Object3D, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import type { SeatInputs } from './seatPoints.ts';

type Vec3 = [number, number, number];

/** At most this many vertices per marker set are evaluated (they are spread evenly over the set). */
const MAX_PER_MARKER = 96;
/** The body's vertices are bucketed by rest position into cells this fraction of its size (about 4.5 cm). */
const CELL_FRACTION = 1 / 40;
/** At most this many of the lowest cells are searched vertex by vertex (each for the whole body and the trunk). */
const REFINE_CELLS = 24;
/** Bones whose vertices are the trunk (dominant skin weight); imported rigs name them Hips, Spine, Chest. */
const TRUNK_BONE = /(pelvis|hips|spine|chest|clavicle)/i;

/** Body vertices bucketed by rest position: one representative per cell, the members, trunk flags per vertex and cell. */
interface BodyCells {
  reps: number[];
  members: number[][];
  trunk: Uint8Array;
  trunkCell: Uint8Array;
  /** Cell edge in the mesh's local units. */
  cell: number;
}

const markerCache = new WeakMap<BufferGeometry, Map<string, number[]>>();
const cellCache = new WeakMap<BufferGeometry, BodyCells>();

function markerVertices(geometry: BufferGeometry, markers: ReadonlyArray<{ name: string; bit: number }>): Map<string, number[]> {
  let cached = markerCache.get(geometry);
  if (cached) return cached;
  cached = new Map();
  const attribute = geometry.getAttribute('_marker') ?? geometry.getAttribute('_MARKER');
  if (attribute) {
    for (const marker of markers) {
      const all: number[] = [];
      const mask = 1 << marker.bit;
      for (let i = 0; i < attribute.count; i++) if ((Math.round(attribute.getX(i)) & mask) !== 0) all.push(i);
      const step = Math.max(1, Math.ceil(all.length / MAX_PER_MARKER));
      cached.set(marker.name, all.filter((_, i) => i % step === 0));
    }
  }
  markerCache.set(geometry, cached);
  return cached;
}

function bodyCells(geometry: BufferGeometry, skeleton: Skeleton): BodyCells {
  const cached = cellCache.get(geometry);
  if (cached) return cached;
  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  const count = position?.count ?? 0;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      const x = position?.getComponent(i, a) ?? 0;
      lo[a] = Math.min(lo[a] ?? x, x);
      hi[a] = Math.max(hi[a] ?? x, x);
    }
  }
  const size = Math.max(...hi.map((h, a) => h - (lo[a] ?? h)), 0);
  const cell = Math.max(1e-6, size * CELL_FRACTION);
  const byKey = new Map<string, number[]>();
  const trunk = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const key = `${Math.floor((position?.getX(i) ?? 0) / cell)},${Math.floor((position?.getY(i) ?? 0) / cell)},${Math.floor((position?.getZ(i) ?? 0) / cell)}`;
    const list = byKey.get(key);
    if (list) list.push(i);
    else byKey.set(key, [i]);
    let bone = -1;
    let weight = 0;
    for (let k = 0; skinIndex && skinWeight && k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      if (w > weight) {
        weight = w;
        bone = skinIndex.getComponent(i, k);
      }
    }
    trunk[i] = TRUNK_BONE.test(skeleton.bones[bone]?.name ?? '') ? 1 : 0;
  }
  const members = [...byKey.values()];
  const trunkCell = Uint8Array.from(members, (m) => (m.some((i) => trunk[i] === 1) ? 1 : 0));
  const result = { reps: members.map((m) => m[0] ?? 0), members, trunk, trunkCell, cell };
  cellCache.set(geometry, result);
  return result;
}

export interface MeasureOptions {
  /** The runtime root (its parent's space is the result space). */
  root: Object3D;
  body: SkinnedMesh;
  skeleton: Skeleton;
  /** Marker sets of the body (body.meta.json `markers`). */
  markers: ReadonlyArray<{ name: string; bit: number }>;
  /** The active clip's seat point (manifest `clip.seatPoint`). */
  clipSeat?: { bone: string; offset: Vec3 } | undefined;
}

export function measureSeatInputs(opts: MeasureOptions): SeatInputs {
  const { root, body, skeleton } = opts;
  root.updateMatrixWorld(true);
  // world → runtime-root local → entity root (the root's own matrix carries the height scale and the floor lift).
  const toEntity = new Matrix4().copy(root.matrixWorld).invert().premultiply(root.matrix);
  const toVec = (v: Vector3): Vec3 => [v.x, v.y, v.z];
  const jointOf = (name: string): Vec3 | null => {
    const bone = skeleton.getBoneByName(name);
    return bone ? toVec(bone.getWorldPosition(new Vector3()).applyMatrix4(toEntity)) : null;
  };

  let clipPoint: Vec3 | null = null;
  const seatBone = opts.clipSeat ? skeleton.getBoneByName(opts.clipSeat.bone) : undefined;
  if (opts.clipSeat && seatBone) {
    const [x, y, z] = opts.clipSeat.offset;
    clipPoint = toVec(seatBone.localToWorld(new Vector3(x, y, z)).applyMatrix4(toEntity));
  }
  const pelvis = jointOf('pelvis');
  const knees: Vec3[] = [];
  for (const name of ['calf_l', 'calf_r']) {
    const knee = jointOf(name);
    if (knee) knees.push(knee);
  }

  const markers: Record<string, Vec3[]> = {};
  const meshToEntity = new Matrix4().multiplyMatrices(toEntity, body.matrixWorld);
  const v = new Vector3();
  const at = (i: number): Vec3 => toVec(body.getVertexPosition(i, v).applyMatrix4(meshToEntity));
  let lowest: Vec3 | null = null;
  for (const [name, indices] of markerVertices(body.geometry, opts.markers)) {
    const points = indices.map(at);
    markers[name] = points;
    for (const p of points) if (!lowest || p[1] < lowest[1]) lowest = p;
  }
  // The lowest points of the body and of the trunk: one vertex per rest-position cell first, then every vertex of the
  // lowest cells that could hold a lower one (posed, a cell's vertices stay within about its diagonal of its first
  // vertex). Exact to a few mm at a fifth of a full skinning pass.
  const cells = bodyCells(body.geometry, skeleton);
  const repY = new Float32Array(cells.reps.length);
  let trunkLowest: Vec3 | null = null;
  for (let c = 0; c < cells.reps.length; c++) {
    const i = cells.reps[c] ?? 0;
    const p = at(i);
    repY[c] = p[1];
    if (!lowest || p[1] < lowest[1]) lowest = p;
    if (cells.trunk[i] === 1 && (!trunkLowest || p[1] < trunkLowest[1])) trunkLowest = p;
  }
  const reach = cells.cell * Math.sqrt(3) * meshToEntity.getMaxScaleOnAxis() * 1.25;
  const lowY = lowest?.[1] ?? Infinity;
  const trunkY = trunkLowest?.[1] ?? Infinity;
  const order = [...repY.keys()].filter((c) => (repY[c] ?? Infinity) <= Math.max(lowY, trunkY) + reach).sort((a, b) => (repY[a] ?? 0) - (repY[b] ?? 0));
  let whole = 0;
  let trunkCells = 0;
  for (const c of order) {
    const y = repY[c] ?? Infinity;
    const near = whole < REFINE_CELLS && y <= lowY + reach;
    const nearTrunk = trunkCells < REFINE_CELLS && cells.trunkCell[c] === 1 && y <= trunkY + reach;
    if (!near && !nearTrunk) continue;
    if (near) whole++;
    if (nearTrunk) trunkCells++;
    for (const i of cells.members[c] ?? []) {
      const isTrunk = cells.trunk[i] === 1;
      if (!near && !isTrunk) continue;
      const p = at(i);
      if (!lowest || p[1] < lowest[1]) lowest = p;
      if (isTrunk && (!trunkLowest || p[1] < trunkLowest[1])) trunkLowest = p;
    }
  }
  return { clipPoint, pelvis, markers, knees, lowest, trunkLowest, neck: jointOf('neck_01') };
}

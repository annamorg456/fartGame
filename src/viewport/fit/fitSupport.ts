// Support measurement in the live scene for the Fit layer (SPEC §43.1, QR1): rays against the attach target's meshes
// (three-mesh-bvh, the ATT2 caster) plus the room floor plane at y = 0, cached per character until the target, the
// seat space or the pose family changes (keys rounded to 1 mm), so a still scene measures once. The result depends only
// on the geometry at the frame, so scrubbing and rendering agree. Inside boxes the walls are measured along the box's
// own axes (and under its rim); lying measures the floor plane too. No React.
import { type Mesh, type Object3D, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { docs } from '../../document/store.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { type CastRay, meshCaster } from '../../interaction/attachment/autoPlace.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import {
  type LyingSupport, measureLying, measureSupport, type SeatSpace, type Support, type Vec3,
} from '../../interaction/fit/support.ts';
import { installBvh } from '../floorSnap/floorSnap.ts';
import { rootOf } from '../objects.ts';

/** The room floor plane (world y). */
export const ROOM_FLOOR_Y = 0;

/** A rest point this far under a hollow prop's rim (or half its depth for shallow ones) is inside it (m, unscaled). */
const INSIDE_MARGIN = 0.05;

const supports = new Map<Id, { key: string; value: Support }>();
const lyings = new Map<Id, { key: string; value: LyingSupport }>();
const meshCache = new WeakMap<Object3D, { count: number; meshes: Mesh[] }>();

const k = (v: number): string => (Math.round(v * 1000) / 1000).toFixed(3);
const keyOf = (parts: ReadonlyArray<number | string>): string => parts.map((p) => (typeof p === 'number' ? k(p) : p)).join('|');

function spaceKey(space: SeatSpace): string {
  return keyOf([...space.origin, ...space.up, ...space.forward]);
}

/** Visible, pickable meshes of a target (BVH built once), re-collected when its child count changes. */
function meshesOf(root: Object3D): Mesh[] {
  let count = 0;
  root.traverse(() => {
    count++;
  });
  const cached = meshCache.get(root);
  if (cached && cached.count === count) return cached.meshes;
  installBvh();
  const meshes: Mesh[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.visible || mesh.userData.noPick) return;
    if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh) return; // characters are measured from their capsules
    if (!mesh.geometry.boundsTree) mesh.geometry.computeBoundsTree();
    meshes.push(mesh);
  });
  meshCache.set(root, { count, meshes });
  return meshes;
}

function targetKey(root: Object3D | null): string {
  if (!root) return 'floor';
  root.updateWorldMatrix(true, false);
  return keyOf(root.matrixWorld.elements);
}

/** The caster and target key for an attachment (object targets; the floor and characters cast nothing). */
export function targetCaster(attachment: Attachment): { cast: CastRay; key: string } {
  if (attachment.target.type !== 'object') return { cast: () => [], key: attachment.target.type };
  const root = rootOf(attachment.target.id) ?? null;
  if (!root) return { cast: () => [], key: 'missing' };
  return { cast: meshCaster(meshesOf(root)), key: `${attachment.target.id}|${targetKey(root)}` };
}

/**
 * True when the character rests inside a hollow prop (inside boxes: arms and knees stay inside the walls). Sitting on
 * its lid over the top hole is sitting on it, not inside (no walls, the backrest fit as usual): the rest point (auto
 * frame, else the anchor) is then at the rim, not under it.
 */
export function isHollowTarget(doc: SceneDoc, attachment: Attachment): boolean {
  if (attachment.target.type !== 'object') return false;
  const entity = doc.entities[attachment.target.id];
  if (entity?.kind !== 'prop') return false;
  const asset = useAssets.getState().registry?.get(entity.assetId);
  if (!asset?.hollow && !asset?.openings?.length) return false;
  const rest = attachment.autoFrame?.position ?? asset.anchors?.find((a) => a.id === attachment.anchor)?.position;
  if (!asset.hollow || !rest) return true;
  const { rimHeight, innerFloorHeight } = asset.hollow;
  return (rest[1] ?? 0) < rimHeight - Math.min(INSIDE_MARGIN, 0.5 * (rimHeight - innerFloorHeight));
}

/** The target's horizontal axes in world (its local X and Z) and its rim height, for a box's walls along its sides. */
function wallsFrameOf(doc: SceneDoc, attachment: Attachment): { wallAxes: [Vec3, Vec3]; wallTop?: number } | undefined {
  if (attachment.target.type !== 'object') return undefined;
  const root = rootOf(attachment.target.id);
  if (!root) return undefined;
  root.updateWorldMatrix(true, false);
  const x = new Vector3().setFromMatrixColumn(root.matrixWorld, 0);
  const z = new Vector3().setFromMatrixColumn(root.matrixWorld, 2);
  const entity = doc.entities[attachment.target.id];
  const rim = entity?.kind === 'prop' ? useAssets.getState().registry?.get(entity.assetId)?.hollow?.rimHeight : undefined;
  const top = rim === undefined ? {} : { wallTop: new Vector3(0, rim, 0).applyMatrix4(root.matrixWorld).y };
  return { wallAxes: [[x.x, x.y, x.z], [z.x, z.y, z.z]], ...top };
}

/** The seated support of a character, measured (or from the cache); `doc` (default: the open document) for the rim. */
export function supportFor(
  id: Id, attachment: Attachment, space: SeatSpace, height: number, inside: boolean, doc: SceneDoc = docs.store.getState().doc,
): Support {
  const { cast, key: tk } = targetCaster(attachment);
  const key = `${tk}|${spaceKey(space)}|${k(height)}|${inside ? 1 : 0}`;
  const hit = supports.get(id);
  if (hit && hit.key === key) return hit.value;
  const frame = inside ? wallsFrameOf(doc, attachment) : undefined;
  const value = measureSupport({ cast, space, floorWorldY: ROOM_FLOOR_Y, height, inside, ...frame });
  supports.set(id, { key, value });
  return value;
}

/**
 * The lying support of a character, measured (or from the cache). The pelvis is quantized to 2 cm and the axis to 2°
 * and the measurement uses the quantized values, so breathing does not re-measure and the result stays a pure function
 * of the frame.
 */
export function lyingFor(id: Id, attachment: Attachment, space: SeatSpace, height: number, pelvis: Vec3, axis: Vec3): LyingSupport {
  const { cast, key: tk } = targetCaster(attachment);
  const qp: Vec3 = [Math.round(pelvis[0] / 0.02) * 0.02, Math.round(pelvis[1] / 0.02) * 0.02, Math.round(pelvis[2] / 0.02) * 0.02];
  const step = (2 * Math.PI) / 180;
  const angle = Math.round(Math.atan2(axis[0], axis[2]) / step) * step;
  const qa: Vec3 = [Math.sin(angle), 0, Math.cos(angle)];
  const key = `${tk}|${spaceKey(space)}|${k(height)}|${keyOf([...qp, angle])}`;
  const hit = lyings.get(id);
  if (hit && hit.key === key) return hit.value;
  const value = measureLying({ cast, space, floorWorldY: ROOM_FLOOR_Y, height }, qp, qa);
  lyings.set(id, { key, value });
  return value;
}

/** Drops a character's cached measurements (removed characters). */
export function forgetSupport(id: Id): void {
  supports.delete(id);
  lyings.delete(id);
}

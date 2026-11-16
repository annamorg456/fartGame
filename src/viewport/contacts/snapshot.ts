// The live scene measured for the contact scan and solver (SPEC §41, CLIP1): every visible character's contact
// proxies (posed bones, radii refitted from its body) and solver pose, the furniture and props as BVH meshes (one
// obstacle per entity, world boxes first), the room's walls (its floor is the floor plane) and the floor plane, and
// the stacking relation. Read after the frame has been posed. No React.
import { Box3, type Mesh, SkinnedMesh, Vector3 } from 'three';
import { targetMeshes } from '../../app/autoAttach.ts';
import { ROOM_SELECTION } from '../../app/roomActions.ts';
import type { Entity, Id, SceneDoc } from '../../document/types.ts';
import type { AttachmentTarget } from '../../interaction/attachment/model.ts';
import { segmentVsMesh } from '../../interaction/contacts/meshContact.ts';
import type { BodyInput, FrameInput, MeshObstacle, PlaneObstacle } from '../../interaction/contacts/scan.ts';
import type { Penetration, Segment } from '../../interaction/contacts/shapes.ts';
import type { PoseSnapshot } from '../../interaction/contacts/solve.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { poseOf, proxiesOf, scaleOf } from './liveProxies.ts';
import { softGive } from '../soft/softSink.ts';

const v = new Vector3();
const box = new Box3();

/** Is `upper` resting on `lower` (directly or through characters stacked in between)? */
export function stackedOn(doc: SceneDoc, upper: Id, lower: Id): boolean {
  let id: Id | undefined = upper;
  for (let i = 0; i < 8 && id; i++) {
    const e: Entity | undefined = doc.entities[id];
    const target: AttachmentTarget | undefined = e?.kind === 'character' ? e.attachment?.target : undefined;
    if (target?.type !== 'character') return false;
    if (target.id === lower) return true;
    id = target.id;
  }
  return false;
}

interface MeshSet {
  meshes: Mesh[];
}

/** One obstacle per entity: the deepest penetration over its meshes, boxes tested first. */
function meshObstacle(id: Id | null, kind: 'object' | 'room', name: string, set: MeshSet): MeshObstacle {
  const boxes = set.meshes.map((m) => {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    return (m.geometry.boundingBox ?? new Box3()).clone().applyMatrix4(m.matrixWorld);
  });
  const test = (p: Segment): Penetration | null => {
    box.makeEmpty().expandByPoint(v.set(...p.a)).expandByPoint(v.set(...p.b)).expandByScalar(p.radius);
    let best: Penetration | null = null;
    for (let i = 0; i < set.meshes.length; i++) {
      const mesh = set.meshes[i];
      if (!mesh || !boxes[i]?.intersectsBox(box)) continue;
      const pen = segmentVsMesh(p, mesh);
      // The room's floor is the floor plane.
      if (!pen || (kind === 'room' && pen.normal[1] > 0.9 && pen.point[1] < 0.05)) continue;
      if (!best || pen.depth > best.depth) best = pen;
    }
    return best;
  };
  return { id, kind, name, test };
}

/** Furniture, props and the room, as obstacles (meshes measured at their current world placement). */
export function sceneObstacles(doc: SceneDoc): MeshObstacle[] {
  const out: MeshObstacle[] = [];
  const room = rootOf(ROOM_SELECTION);
  if (room) {
    const meshes = targetMeshes(room).filter((m) => !(m instanceof SkinnedMesh));
    if (meshes.length) out.push(meshObstacle(null, 'room', 'walls', { meshes }));
  }
  for (const [id, entity] of Object.entries(doc.entities)) {
    if (entity.kind !== 'prop' || !entity.visible) continue;
    const root = rootOf(id);
    if (!root) continue;
    const meshes = targetMeshes(root).filter((m) => !(m instanceof SkinnedMesh));
    if (!meshes.length) continue;
    const obstacle = meshObstacle(id, 'object', entity.name, { meshes });
    // QR8: bodies sink into soft furniture by design (the meshes are measured at rest).
    const give = softGive(entity);
    out.push(give > 0 ? { ...obstacle, give } : obstacle);
  }
  return out;
}

export const FLOOR_PLANE: PlaneObstacle = { kind: 'floor', name: 'floor', point: [0, 0, 0], normal: [0, 1, 0] };

export interface LiveFrame {
  input: FrameInput;
  poses: Map<Id, PoseSnapshot>;
}

/** Measures the posed scene: bodies (in scope or not), obstacles and the poses of the bodies in scope. */
export function measureFrame(doc: SceneDoc, scope: ReadonlySet<Id>, obstacles: readonly MeshObstacle[]): LiveFrame {
  const bodies: BodyInput[] = [];
  const poses = new Map<Id, PoseSnapshot>();
  for (const [id, entity] of Object.entries(doc.entities)) {
    if (entity.kind !== 'character' || !entity.visible) continue;
    const runtime = characterRuntimes.get(id);
    if (!runtime) continue;
    runtime.root.updateMatrixWorld(true);
    const inScope = scope.has(id);
    const target = entity.attachment?.target;
    bodies.push({
      id, name: entity.name, proxies: proxiesOf(entity, runtime), scale: scaleOf(entity), inScope,
      attachedTo: target && target.type !== 'floor' ? target.id : null,
    });
    if (inScope) poses.set(id, poseOf(entity, runtime));
  }
  return { input: { bodies, planes: [FLOOR_PLANE], meshes: obstacles, stackedOn: (a, b) => stackedOn(doc, a, b) }, poses };
}

// Attach to anything (SPEC §33.3, ATT2): the action bar and the context menu call these. Predefined anchors first (the
// nearest compatible free one to the clicked point or the character), else auto placement on the target's real mesh
// (interaction/attachment/autoPlace.ts) with the live scene measured here: the target's meshes (BVH raycasts), bounds,
// hollow metadata, declared front, the camera and the character. Character targets store the frame relative to the bone
// with the highest skin weight at the hit. Also "Lift out of clipping" (§33.2) with the body proxy capsules; CLIP1
// (§41): with the contact solver's proxies (hands and feet left out: limbs are fixed by IK, not by lifting the body).
// S1: on a character, the nearest free stack anchor offering the action's pose comes first (§29.1, §33.3).
import { Matrix4, Mesh, type Object3D, SkinnedMesh, Vector3 } from 'three';
import { attachCharacter, setPlacement } from '../document/commands/attachment.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Id, Vec3 } from '../document/types.ts';
import { allowedClips } from '../interaction/anchors.ts';
import {
  ACTION_ANCHOR_TYPES, ACTION_FAMILIES, ACTION_LABELS, type AttachAction, type AutoPlacement, autoPlace, type CastRay, describeTarget, dominantBone, floorPlace,
  meshBounds, meshCaster, worldFrameToLocal,
} from '../interaction/attachment/autoPlace.ts';
import { liftOutOfClipping, type LiftTargets } from '../interaction/attachment/lift.ts';
import { type AttachmentPose, type AttachmentTarget, type AutoFrame, createAttachment, POSE_LABELS, wouldCycle } from '../interaction/attachment/model.ts';
import { nearestFree } from '../interaction/snap.ts';
import { freeWorldAnchors } from '../viewport/anchors/anchorWorld.ts';
import { installBvh } from '../viewport/floorSnap/floorSnap.ts';
import { attachmentSpaceOf, worldPositionOf } from '../viewport/gizmo/attachmentSpace.ts';
import { rootOf, viewState } from '../viewport/objects.ts';
import { proxiesOf } from '../viewport/contacts/liveProxies.ts';
import { characterRuntimes } from '../viewport/views/characterRuntimes.ts';
import { clipsForSex, hasAnchors, snapCharacterTo } from './anchorActions.ts';
import { useAssets } from './assets.ts';
import { familyClip, targetName } from './attachmentActions.ts';
import { editor } from './editorStore.ts';
import { ROOM_SELECTION } from './roomActions.ts';
import { stackForAction } from './stackActions.ts';

const doc = () => docs.store.getState().doc;

function character(id: Id): CharacterEntity | undefined {
  const entity = doc().entities[id];
  return entity?.kind === 'character' ? entity : undefined;
}

export interface AttachRequest {
  action: AttachAction;
  /** The pose family chosen in the dropdown; null/undefined = auto. */
  pose?: AttachmentPose | null | undefined;
  /** The clicked world point (context menu). */
  point?: Vec3 | null | undefined;
}

/** The character and target of the current selection (the action bar): a character plus at most one other item. */
export function selectionPair(selection: readonly Id[]): { characterId: Id; target: AttachmentTarget } | null {
  const entities = doc().entities;
  const characterId = selection.find((id) => entities[id]?.kind === 'character');
  if (!characterId) return null;
  const others = selection.filter((id) => id !== characterId);
  if (others.length > 1) return null;
  const other = others[0];
  if (!other || other === ROOM_SELECTION) return { characterId, target: { type: 'floor' } };
  const entity = entities[other];
  // Cameras (C1) and lights (LGT1) are not something to sit on.
  if (!entity || entity.kind === 'camera' || entity.kind === 'light') return null;
  return { characterId, target: entity.kind === 'character' ? { type: 'character', id: other } : { type: 'object', id: other } };
}

/** The action bar's entry point: the selected character onto the selected target (or the floor). */
export function attachSelection(request: AttachRequest): boolean {
  const pair = selectionPair(editor.get().selection);
  return pair ? attachWithAction(pair.characterId, pair.target, request) : false;
}

/** Sit / Sit inside / Lay / Stand on / Kneel / Lean (one command). Returns false (with a toast) when not possible. */
export function attachWithAction(characterId: Id, target: AttachmentTarget, request: AttachRequest): boolean {
  const self = character(characterId);
  if (!self) return false;
  if (target.type !== 'floor' && (target.id === characterId || !doc().entities[target.id])) return false;
  if (wouldCycle(doc(), characterId, target)) {
    editor.toast('That would make a loop: the target already rests on this character', 'error');
    return false;
  }
  if (target.type === 'object' && hasAnchors(target.id) && tryAnchor(self, target.id, request)) return true;
  if (target.type === 'character' && request.action !== 'sit-inside'
    && stackForAction(characterId, target.id, request.pose ? [request.pose] : ACTION_FAMILIES[request.action], request.point ?? null)) return true;
  if (target.type === 'floor' && request.action === 'lean' && !request.point && tryAnchor(self, null, request)) return true;

  installBvh();
  const placed = place(self, target, request);
  if (!placed) {
    editor.toast(`Nothing to ${ACTION_LABELS[request.action].toLowerCase()} on there`, 'error');
    return false;
  }
  const clipId = familyClip(placed.result.pose, self.source.sex);
  const attachment = { ...createAttachment(target, placed.result.pose, placed.frame), clipId };
  const label = `${POSE_LABELS[placed.result.pose]} on ${targetName(target)}`;
  docs.dispatch(attachCharacter, { id: characterId, attachment, clipId, label });
  if (placed.result.fellBack) editor.toast(`${targetName(target)} has no opening: sitting on top`);
  return true;
}

/** A predefined anchor compatible with the action (and the chosen pose), nearest to the click or the character. */
function tryAnchor(self: CharacterEntity, ownerId: Id | null, request: AttachRequest): boolean {
  const types = ACTION_ANCHOR_TYPES[request.action];
  if (types.length === 0) return false;
  const available = clipsForSex(self.source.sex);
  const registry = useAssets.getState().registry;
  const familyOf = (clipId: string): string | undefined => registry?.get(clipId)?.clip?.family;
  const clipFor = (clips: string[]): string | undefined => (request.pose ? clips.find((c) => familyOf(c) === request.pose) : clips[0]);
  const owner = ownerId ?? 'room';
  const candidates = freeWorldAnchors(doc(), self.id).filter((a) => a.owner === owner && types.includes(a.anchor.type));
  const from = request.point ?? pelvisOf(self);
  const pick = nearestFree(candidates, from, (a) => clipFor(allowedClips(a.anchor, available)) !== undefined);
  if (!pick) return false;
  return snapCharacterTo(self.id, pick, clipFor(allowedClips(pick.anchor, available)));
}

function pelvisOf(self: CharacterEntity): Vec3 {
  const bone = characterRuntimes.get(self.id)?.boneWorld('pelvis');
  if (bone) {
    const v = bone.getWorldPosition(new Vector3());
    return [v.x, v.y, v.z];
  }
  const p = worldPositionOf(self);
  return [p[0], p[1] + 0.9, p[2]];
}

/** Visible meshes under a root (static meshes get a BVH; skinned meshes are measured in their current pose). */
export function targetMeshes(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!(o instanceof Mesh) || !o.visible || o.userData.noPick) return;
    if (o instanceof SkinnedMesh) {
      o.computeBoundingSphere();
      o.computeBoundingBox();
    } else if (!o.geometry.boundsTree) {
      o.geometry.computeBoundsTree();
    }
    out.push(o);
  });
  return out;
}

const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** Height of the lean contact (shoulder blades) above the feet: about three quarters of the standing height. */
function chestHeight(self: CharacterEntity): number {
  const height = characterRuntimes.get(self.id)?.height;
  return height && height > 0.5 ? height * 0.75 : 1.25;
}

/** Nearest wall point at chest height (8 horizontal rays), for Lean on the room without a click point. */
function nearestWall(cast: CastRay, chest: Vec3): Vec3 | null {
  let best: { d: number; p: Vec3 } | null = null;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const hit = cast(chest, [Math.sin(a), 0, Math.cos(a)], 20)[0];
    if (hit && (!best || hit.distance < best.d)) best = { d: hit.distance, p: hit.point };
  }
  return best?.p ?? null;
}

/** The placement in world and the frame in target space (bone space for character targets). */
function place(self: CharacterEntity, target: AttachmentTarget, request: AttachRequest): { result: AutoPlacement; frame: AutoFrame } | null {
  const here = worldPositionOf(self);
  const characterInfo = { position: [here[0], 0, here[2]] as Vec3, chestHeight: chestHeight(self) };
  const camera = viewState.camera ? v3(viewState.camera.position) : null;
  const point = request.point ?? null;

  if (target.type === 'floor') {
    if (request.action !== 'lean') {
      const result = floorPlace({ action: request.action, pose: request.pose, at: point, camera, character: characterInfo });
      return { result, frame: result.frame };
    }
    const room = rootOf(ROOM_SELECTION);
    if (!room) return null;
    const meshes = targetMeshes(room);
    const bounds = meshBounds(meshes);
    if (!bounds) return null;
    const cast = meshCaster(meshes);
    const chest: Vec3 = [here[0], characterInfo.chestHeight, here[2]];
    const toward = point ?? nearestWall(cast, chest);
    if (!toward) return null;
    const result = autoPlace({ action: 'lean', cast, bounds, at: toward, character: characterInfo, camera });
    return result ? { result, frame: result.frame } : null;
  }

  const isCharacter = target.type === 'character';
  const root = isCharacter ? characterRuntimes.get(target.id)?.root : rootOf(target.id);
  const entityRoot = rootOf(target.id);
  if (!root || !entityRoot) return null;
  const meshes = targetMeshes(root);
  const bounds = meshBounds(meshes);
  if (!bounds) return null;
  entityRoot.updateWorldMatrix(true, false);
  const world = entityRoot.matrixWorld;
  const entity = doc().entities[target.id];
  const asset = entity?.kind === 'prop' ? useAssets.getState().registry?.get(entity.assetId) : undefined;
  const result = autoPlace({
    action: request.action, pose: request.pose, cast: meshCaster(meshes), bounds, at: point, camera, character: characterInfo,
    ...describeTarget(world, { hollow: asset?.hollow, front: asset?.front, openings: asset?.openings }),
  });
  if (!result) return null;
  if (isCharacter) return { result, frame: boneFrame(result, entityRoot) };
  return { result, frame: worldFrameToLocal(world, result.frame) };
}

/** Character targets: the frame relative to the bone with the highest skin weight at the hit triangle (§33.3). */
function boneFrame(result: AutoPlacement, entityRoot: Object3D): AutoFrame {
  const hit = result.hit;
  const mesh = hit?.object;
  if (hit?.face && mesh instanceof SkinnedMesh) {
    const index = mesh.geometry.getAttribute('skinIndex');
    const weight = mesh.geometry.getAttribute('skinWeight');
    if (index && weight) {
      const indices: number[] = [];
      const weights: number[] = [];
      for (const vertex of [hit.face.a, hit.face.b, hit.face.c]) {
        for (let k = 0; k < 4; k++) {
          indices.push(index.getComponent(vertex, k));
          weights.push(weight.getComponent(vertex, k));
        }
      }
      const boneIndex = dominantBone(indices, weights);
      const bone = boneIndex === null ? undefined : mesh.skeleton.bones[boneIndex];
      if (bone) {
        bone.updateWorldMatrix(true, false);
        return { ...worldFrameToLocal(bone.matrixWorld, result.frame), bone: bone.name };
      }
    }
  }
  return worldFrameToLocal(new Matrix4().copy(entityRoot.matrixWorld), result.frame);
}

/** Lift out of clipping (§33.2): push along the attach normal until no capsule clips the target; one undo step. */
export function liftOutOfClippingAction(characterId: Id): void {
  const self = character(characterId);
  const attachment = self?.attachment;
  const runtime = characterRuntimes.get(characterId);
  if (!self || !attachment || !runtime) return;
  installBvh();
  const target = attachment.target;
  const targets: LiftTargets = {};
  if (target.type === 'character') {
    const other = characterRuntimes.get(target.id);
    const otherEntity = character(target.id);
    if (other && otherEntity) targets.capsules = proxiesOf(otherEntity, other);
  } else {
    const root = target.type === 'floor' ? rootOf(ROOM_SELECTION) : rootOf(target.id);
    if (root) targets.meshes = targetMeshes(root).filter((m) => !(m instanceof SkinnedMesh));
  }
  const space = attachmentSpaceOf(attachment, self);
  if (!space || (!targets.capsules && !targets.meshes?.length)) {
    editor.toast('Nothing to lift out of', 'error');
    return;
  }
  const up = new Vector3().setFromMatrixColumn(space, 1).normalize();
  const body = proxiesOf(self, runtime).filter((p) => p.region !== 'hand' && p.region !== 'foot');
  const push = liftOutOfClipping(body, targets, v3(up));
  if (push === null) {
    editor.toast('Still clipping after lifting 1 m: adjust the placement by hand', 'error');
    return;
  }
  if (push === 0) {
    editor.toast(`No clipping with ${targetName(target)}`);
    return;
  }
  const y = Math.round((attachment.offset[1] + push) * 10000) / 10000;
  docs.dispatch(setPlacement, { ids: [characterId], patch: { y }, label: 'Lift out of clipping' });
  editor.toast(`Lifted ${Math.round(push * 100)} cm`);
}

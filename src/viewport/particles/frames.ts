// Where emitters are in the viewport (SPEC §22.1–§22.2): world frames of a character bone (with an offset in the
// character's space; characters face +Z), of a prop, or of a world emitter's transform (pure, keyed transforms
// included), and the lighting-preset particle tint.
import { Euler, Quaternion, Vector3 } from 'three';
import { evaluateEntity } from '../../animation/timeline/evaluate.ts';
import type { EmitterEntity, SceneDoc, Transform } from '../../document/types.ts';
import { particleTint } from '../../particles/palettes.ts';
import type { EmitterAttach, Vec3 } from '../../particles/params.ts';
import type { EmitterPath, PathFrame } from '../../particles/path.ts';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

const v = new Vector3();
const q = new Quaternion();
const e = new Euler();
const offset = new Vector3();

function writeFrame(out: PathFrame, p: Vector3, r: Quaternion): void {
  out.position[0] = p.x; out.position[1] = p.y; out.position[2] = p.z;
  out.quaternion[0] = r.x; out.quaternion[1] = r.y; out.quaternion[2] = r.z; out.quaternion[3] = r.w;
}

/** The frame of a transform (XYZ Euler degrees). */
export function transformFrame(t: Transform, out: PathFrame): PathFrame {
  const d = Math.PI / 180;
  q.setFromEuler(e.set(t.rotationDeg[0] * d, t.rotationDeg[1] * d, t.rotationDeg[2] * d, 'XYZ'));
  writeFrame(out, v.set(...t.position), q);
  return out;
}

/**
 * The current world frame of a bone on a character: the bone's position plus `offsetLocal` in the character's space,
 * turned like the character root. False while the character is not built yet.
 */
export function boneFrame(characterId: string, bone: string, offsetLocal: Vec3, out: PathFrame): boolean {
  const root = rootOf(characterId);
  const node = characterRuntimes.get(characterId)?.boneWorld(bone);
  if (!root) return false;
  root.updateWorldMatrix(true, false);
  root.getWorldQuaternion(q);
  if (node) {
    node.updateWorldMatrix(true, false);
    node.getWorldPosition(v);
  } else {
    root.getWorldPosition(v);
    v.y += 0.9;
  }
  v.add(offset.set(...offsetLocal).applyQuaternion(q));
  writeFrame(out, v, q);
  return true;
}

/** The current world frame of a prop's root. */
export function propFrame(propId: string, out: PathFrame): boolean {
  const root = rootOf(propId);
  if (!root) return false;
  root.updateWorldMatrix(true, false);
  root.getWorldPosition(v);
  root.getWorldQuaternion(q);
  writeFrame(out, v, q);
  return true;
}

/** The current frame of an emitter by its attachment (world emitters: their transform at the playhead). */
export function attachFrame(attach: EmitterAttach, transform: Transform, out: PathFrame): boolean {
  if (attach.type === 'bone') return boneFrame(attach.characterId, attach.bone, attach.offset, out);
  if (attach.type === 'prop') return propFrame(attach.propId, out);
  transformFrame(transform, out);
  return true;
}

let trackIds = new WeakMap<object, number>();
let nextTrackId = 1;
const trackId = (o: object): number => {
  let id = trackIds.get(o);
  if (id === undefined) {
    id = nextTrackId++;
    trackIds.set(o, id);
  }
  return id;
};

/** A world emitter's pure path (its keyed transform at each spawn time) and the key it caches under. */
export function worldPath(doc: SceneDoc, emitter: EmitterEntity): { path: EmitterPath; key: string } {
  const source = doc.entities[emitter.id];
  const tracks = doc.timeline.tracks[emitter.id];
  if (source?.kind !== 'emitter' || !tracks?.transformKeys?.length) {
    const t = emitter.transform;
    return { path: (_ts, out) => transformFrame(t, out), key: JSON.stringify([t.position, t.rotationDeg]) };
  }
  return {
    path: (ts, out) => transformFrame(evaluateEntity(source, tracks, ts).transform, out),
    key: `keyed:${trackId(tracks)}:${trackId(source)}`,
  };
}

/** Resets the identity cache (tests). */
export function resetTrackIds(): void {
  trackIds = new WeakMap();
  nextTrackId = 1;
}

/** The particle tint (SPEC §22.1, follow-up #42): self-lit, only the exposure divided out (the room light never dims it). */
export function sceneParticleTint(_scene: SceneDoc): Vec3 {
  const exposure = useViewportLighting.getState().resolved?.exposure ?? 1;
  return particleTint(Math.log2(Math.max(1e-3, exposure)));
}

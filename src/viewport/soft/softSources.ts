// What presses on a soft piece this frame (SPEC §43.8, QR8): the CLIP1 contact proxies of every character near it
// (glutes, thighs, back, head, hands, feet …, at their final placement this frame), and the imprints of bodies that
// left one of its anchors a moment ago (attach step keys), recovering over a few seconds. The imprints are canonical
// (deform.ts sitImprint / lieImprint at the anchor, as deep as that body sank), so they depend only on the document and
// the time: scrubbing and rendering match. No React.
import { Box3, Matrix4, Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { anchorFrameFor, surfaceInFrame } from '../../interaction/anchors.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { attachSpace } from '../../interaction/attachment/resolve.ts';
import type { ContactProxy } from '../../interaction/contacts/proxies.ts';
import {
  bodyMass, lieImprint, MAX_SOFT_PRIMITIVES, recovery, seatSink, sitImprint, type SoftPrimitive, type Vec3,
} from '../../rooms/soft/deform.ts';
import { KIND_RECOVERY, KIND_SINK, pillowRegion, supportAt } from '../../rooms/soft/regions.ts';
import { anchorOf } from '../anchors/anchorWorld.ts';
import { proxiesOf, scaleOf } from '../contacts/liveProxies.ts';
import type { SoftPiece } from './softPieces.ts';

export interface BodyProxies {
  id: Id;
  proxies: ContactProxy[];
  box: Box3;
}

/** Every posed character's contact proxies and their world bounds (once per frame, shared by all pieces). */
export function bodiesOf(scene: SceneDoc, runtimes: Iterable<[Id, CharacterRuntime]>): BodyProxies[] {
  const out: BodyProxies[] = [];
  for (const [id, runtime] of runtimes) {
    const entity = scene.entities[id];
    if (entity?.kind !== 'character' || !entity.visible) continue;
    const proxies = proxiesOf(entity, runtime);
    if (!proxies.length) continue;
    const box = new Box3();
    for (const p of proxies) {
      box.expandByPoint(new Vector3(Math.min(p.a[0], p.b[0]) - p.radius, Math.min(p.a[1], p.b[1]) - p.radius, Math.min(p.a[2], p.b[2]) - p.radius));
      box.expandByPoint(new Vector3(Math.max(p.a[0], p.b[0]) + p.radius, Math.max(p.a[1], p.b[1]) + p.radius, Math.max(p.a[2], p.b[2]) + p.radius));
    }
    out.push({ id, proxies, box });
  }
  return out;
}

/** The live proxies pressing on a piece (world), from bodies whose bounds meet the piece's soft parts. */
export function livePrimitives(world: Box3, bodies: readonly BodyProxies[], out: SoftPrimitive[]): void {
  for (const body of bodies) {
    if (!body.box.intersectsBox(world)) continue;
    for (const p of body.proxies) {
      if (out.length >= MAX_SOFT_PRIMITIVES) return;
      const lo = [Math.min(p.a[0], p.b[0]) - p.radius, Math.min(p.a[1], p.b[1]) - p.radius, Math.min(p.a[2], p.b[2]) - p.radius];
      const hi = [Math.max(p.a[0], p.b[0]) + p.radius, Math.max(p.a[1], p.b[1]) + p.radius, Math.max(p.a[2], p.b[2]) + p.radius];
      if (hi[0]! < world.min.x || lo[0]! > world.max.x || hi[1]! < world.min.y || lo[1]! > world.max.y || hi[2]! < world.min.z || lo[2]! > world.max.z) continue;
      out.push({ a: p.a, b: p.b, radius: p.radius, amount: 1 });
    }
  }
}

const IDENTITY = new Matrix4();
const frame = new Matrix4();
const frameInverse = new Matrix4();
const toWorld = new Matrix4();
const V = new Vector3();

/** Top of the piece's pillows (model space y), from its prepared pillow meshes; null without pillows. */
function pillowTop(piece: SoftPiece): number | null {
  const region = pillowRegion(piece.profile);
  if (!region) return null;
  let top: number | null = null;
  piece.model.updateWorldMatrix(true, true);
  const inverse = new Matrix4().copy(piece.model.matrixWorld).invert();
  for (const entry of piece.meshes) {
    const material = Array.isArray(entry.mesh.material) ? '' : entry.mesh.material.name;
    if (region.materials && !region.materials.includes(material)) continue;
    const box = entry.prepared.box.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse, entry.mesh.matrixWorld));
    top = top === null ? box.max.y : Math.max(top, box.max.y);
  }
  return top;
}

/** The imprint primitives (anchor frame) a body leaves on an anchor of the piece, and the support kind's speed. */
function imprintOf(piece: SoftPiece, doc: SceneDoc, character: CharacterEntity, attachment: Attachment, amount: number): { prims: SoftPrimitive[]; speed: number } | null {
  const def = anchorOf(doc, attachment);
  if (!def) return null;
  const support = supportAt(piece.profile, [def.position[0], def.surfaceHeight, def.position[2]]);
  if (!support) return null;
  const s = scaleOf(character);
  const depth = seatSink(support.kind, support.softness, bodyMass(character.body), amount);
  attachSpace(IDENTITY, anchorFrameFor(def, attachment.pose), frame);
  const speed = KIND_RECOVERY[support.kind];
  // The imprints are built on the surface (y = 0): shift them to the frame's surface height.
  const surface = surfaceInFrame(def, attachment.pose);
  const onSurface = (prims: SoftPrimitive[]): SoftPrimitive[] =>
    prims.map((p) => ({ ...p, a: [p.a[0], p.a[1] + surface, p.a[2]], b: [p.b[0], p.b[1] + surface, p.b[2]] }));
  if (!attachment.pose.startsWith('lay')) return { prims: onSurface(sitImprint(s, depth)), speed };
  // Lying: toward the pillows when the piece has them (heads rest there), else the frame's back.
  frameInverse.copy(frame).invert();
  const region = pillowRegion(piece.profile);
  let head: Vec3 = [0, 0, -1];
  let headY: number | null = null;
  if (region?.min && region.max) {
    const center: Vec3 = [(region.min[0] + region.max[0]) / 2, 0, (region.min[2] + region.max[2]) / 2];
    // The pillow on the body's side: the anchor's x when it lies within the pillow area.
    center[0] = Math.min(region.max[0], Math.max(region.min[0], def.position[0]));
    V.set(center[0], def.surfaceHeight, center[2]).applyMatrix4(frameInverse);
    const l = Math.hypot(V.x, V.z);
    if (l > 0.2 && l < 1.4) {
      head = [V.x / l, 0, V.z / l];
      const top = pillowTop(piece);
      if (top !== null) headY = top - def.surfaceHeight;
    }
  }
  const headSink = KIND_SINK.pillow * amount;
  return { prims: onSurface(lieImprint(s, depth, head, headY, headSink)), speed };
}

/**
 * Imprints of bodies that left an anchor of this piece within the recovery window before `t` (world), from the
 * characters' attach step keys: a key whose previous value sat on this piece and whose own value does not (or sits on
 * another anchor) starts a recovery at its time.
 */
export function imprintPrimitives(piece: SoftPiece, doc: SceneDoc, t: number, amount: number, out: SoftPrimitive[]): void {
  piece.model.updateWorldMatrix(true, false);
  for (const [id, track] of Object.entries(doc.timeline.tracks)) {
    const keys = track.attachKeys;
    if (!keys || keys.length < 2) continue;
    const character = doc.entities[id];
    if (character?.kind !== 'character') continue;
    for (let k = 1; k < keys.length; k++) {
      const key = keys[k]!;
      if (key.t > t) break;
      const prev = keys[k - 1]!.value.attachment;
      if (!prev || prev.target.type !== 'object' || prev.target.id !== piece.id) continue;
      const next = key.value.attachment;
      if (next && next.target.type === 'object' && next.target.id === piece.id && next.anchor === prev.anchor) continue;
      const imprint = imprintOf(piece, doc, character, prev, amount);
      if (!imprint) continue;
      const left = recovery(t - key.t, imprint.speed);
      if (!(left > 0)) continue;
      toWorld.multiplyMatrices(piece.model.matrixWorld, frame);
      for (const p of imprint.prims) {
        if (out.length >= MAX_SOFT_PRIMITIVES) return;
        const a = V.set(...p.a).applyMatrix4(toWorld);
        const aw: Vec3 = [a.x, a.y, a.z];
        const b = V.set(...p.b).applyMatrix4(toWorld);
        out.push({ a: aw, b: [b.x, b.y, b.z], radius: p.radius, amount: left });
      }
    }
  }
}

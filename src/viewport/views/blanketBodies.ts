// Bodies under a blanket (SPEC §28.1, §29.8, BL1): the body proxy capsules of every visible character over a bed, in
// the bed's space, capped at 6 characters (72 capsules). Also the blanket CPU time the dev HUD shows (§15: 1.5 ms or
// less with two characters on the bed). three.js only, no React.
// CLIP2 (SPEC §41): a character stacked on another one that is over the bed (attached to it: sitting or lying on it)
// is on top of the blanket: its capsules go to `aboveOut` and press the cloth onto the body underneath instead of
// raising it. S3 (§29.8): a blanket set "over the pile" goes over every character over the bed, stacked ones too.
import { Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { capsuleFade, type FieldCapsule, fieldFootZ } from '../../blanket/heightfield.ts';
import type { BedSupport } from '../../blanket/model.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { characterRuntimes } from './characterRuntimes.ts';

const MAX_BODIES = 6;
const inverse = new Matrix4();
const v = new Vector3();
const scale = new Vector3();
const rotation = new Quaternion();

/**
 * BL3 (§38.1): extra blanket-only capsules through the feet and hands (the shared proxy stops at the ankles and
 * wrists), so raised feet and fingers sticking up tent the cloth instead of poking through it: [from bone, to bone,
 * extension past `to`, radius factor of the matching limb capsule].
 */
const EXTREMITIES: ReadonlyArray<{ id: string; from: string; to: string; extend: number; limb: string; k: number }> = [
  { id: 'foot_l', from: 'foot_l', to: 'ball_l', extend: 0.7, limb: 'shin_l', k: 0.85 },
  { id: 'foot_r', from: 'foot_r', to: 'ball_r', extend: 0.7, limb: 'shin_r', k: 0.85 },
  { id: 'hand_l', from: 'hand_l', to: 'middle_01_l', extend: 0.9, limb: 'forearm_l', k: 0.85 },
  { id: 'hand_r', from: 'hand_r', to: 'middle_01_r', extend: 0.9, limb: 'forearm_r', k: 0.85 },
];
const MAX_CAPSULES_PER_BODY = 16;
const va = new Vector3();
const vb = new Vector3();

/** A character over the bed: its id and pelvis center (bed space), for fart bumps. */
export interface BedBody {
  id: Id;
  pelvis: [number, number, number];
}

export function bedCapsules(bed: Object3D, support: BedSupport, scene: SceneDoc, bodiesOut: BedBody[] = [], aboveOut: FieldCapsule[] = [], overPile = false): FieldCapsule[] {
  bodiesOut.length = 0;
  aboveOut.length = 0;
  inverse.copy(bed.matrixWorld).invert();
  bed.matrixWorld.decompose(v, rotation, scale);
  const radiusScale = 1 / Math.max(1e-6, (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3);
  const halfW = support.width / 2 + 0.1;
  const z0 = support.centerZ - support.length / 2 - 0.1;
  const z1 = fieldFootZ(support) + 0.05;
  // The field's area: capsules fade in over their last 5 cm into it (§38.1).
  const fieldHalf = support.width / 2 + 0.05;
  const fieldHead = support.centerZ - support.length / 2;
  const fieldFoot = fieldFootZ(support);
  const found: Array<{ id: Id; capsules: FieldCapsule[]; pelvis: [number, number, number] | null }> = [];
  for (const id of characterIds(scene)) {
    if (found.length >= MAX_BODIES) break;
    const runtime = characterRuntimes.get(id);
    if (!runtime) continue;
    const local: FieldCapsule[] = [];
    let over = false;
    let pelvis: [number, number, number] | null = null;
    const radii = new Map<string, number>();
    for (const c of runtime.proxy.capsules()) {
      const a = toLocal(c.a);
      const b = toLocal(c.b);
      const r = c.radius * radiusScale;
      radii.set(c.id, r);
      local.push({ a, b, radius: r });
      if (c.id === 'pelvis') pelvis = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (!over) over = overlaps(a, b, r, halfW, z0, z1, support.top);
    }
    if (!over) continue;
    for (const x of EXTREMITIES) {
      const from = runtime.boneWorld(x.from);
      const to = runtime.boneWorld(x.to);
      const limb = radii.get(x.limb);
      if (!from || !to || limb === undefined) continue;
      from.getWorldPosition(va);
      to.getWorldPosition(vb);
      vb.sub(va).multiplyScalar(1 + x.extend).add(va);
      local.push({ a: toLocal([va.x, va.y, va.z]), b: toLocal([vb.x, vb.y, vb.z]), radius: limb * x.k });
    }
    const capsules = local.slice(0, MAX_CAPSULES_PER_BODY);
    for (const c of capsules) c.weight = capsuleFade(c, fieldHalf, fieldHead, fieldFoot);
    found.push({ id, capsules, pelvis });
  }
  const over = new Set(found.map((f) => f.id));
  const out: FieldCapsule[] = [];
  for (const f of found) {
    // S3 (§29.8): a blanket over the pile goes over everyone in it.
    if (!overPile && onTop(scene, f.id, over)) {
      aboveOut.push(...f.capsules);
      continue;
    }
    out.push(...f.capsules);
    if (f.pelvis) bodiesOut.push({ id: f.id, pelvis: f.pelvis });
  }
  return out;
}

/** CLIP2: a character attached to another character that is over the bed lies or sits on top of the blanket. */
function onTop(scene: SceneDoc, id: Id, over: ReadonlySet<Id>): boolean {
  const e = scene.entities[id];
  const target = e?.kind === 'character' ? e.attachment?.target : undefined;
  return target?.type === 'character' && target.id !== id && over.has(target.id);
}

function characterIds(scene: SceneDoc): Id[] {
  return scene.order.filter((id) => {
    const e = scene.entities[id];
    return e?.kind === 'character' && e.visible;
  });
}

function toLocal(p: [number, number, number]): [number, number, number] {
  v.set(p[0], p[1], p[2]).applyMatrix4(inverse);
  return [v.x, v.y, v.z];
}

function overlaps(a: number[], b: number[], r: number, halfW: number, z0: number, z1: number, top: number): boolean {
  const minX = Math.min(a[0]!, b[0]!) - r;
  const maxX = Math.max(a[0]!, b[0]!) + r;
  const minZ = Math.min(a[2]!, b[2]!) - r;
  const maxZ = Math.max(a[2]!, b[2]!) + r;
  const maxY = Math.max(a[1]!, b[1]!) + r;
  const minY = Math.min(a[1]!, b[1]!) - r;
  return maxX > -halfW && minX < halfW && maxZ > z0 && minZ < z1 && maxY > top && minY < top + 0.9;
}

/** Blanket CPU time per frame (all blankets), smoothed, for the dev HUD. */
export const blanketTiming = {
  frame: -1,
  acc: 0,
  avg: 0,
  active: false,
  report(frame: number, ms: number): void {
    if (frame !== this.frame) {
      if (this.frame >= 0) this.avg = this.avg * 0.9 + this.acc * 0.1;
      this.acc = 0;
      this.frame = frame;
    }
    this.acc += ms;
    this.active = true;
  },
};

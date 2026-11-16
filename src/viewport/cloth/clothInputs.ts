// Records a blanket's cloth-bake inputs from the posed live scene (SPEC §44.1, BLQ1): after the scene is stepped to a
// frame (the contact scan's host), the blanket's evaluated cover / fold / side lifts, every visible character's CLIP1
// contact proxies in bed space (when any of them comes near the cloth: beside the bed, on it, kneeling at the foot);
// BLQ2: the leak, each body's hands with their grab weights and its torso frame with the burrito wrap weight
// (grabWindows.ts), and the trapped gas entering its pockets (BL3's trapped farts, pressure.ts). Bodies keep the slot
// they first got in the recording, so the bake can sweep each proxy from one frame to the next. BLQ3: each proxy is
// padded for the clothes, shoes and hair over it (padding.ts). No React.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { coverGas } from '../../app/coverState.ts';
import { HAND_FLOATS } from '../../blanket/cloth/grab.ts';
import {
  type BakeInputs, BODY_FLOATS, BUMP_FLOATS, CAPSULE_FLOATS, CAPSULE_SLOTS, CLOTH_FPS, MAX_BODIES, MAX_BUMPS, PARAM_FLOATS,
  SLOTS_PER_BODY,
} from '../../blanket/cloth/inputs.ts';
import { clothPadding } from '../../blanket/cloth/padding.ts';
import { injectShare } from '../../blanket/cloth/pressure.ts';
import { grabWeightsAt } from '../../blanket/grabWindows.ts';
import type { BedSupport } from '../../blanket/model.ts';
import { docs } from '../../document/store.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { proxiesOf } from '../contacts/liveProxies.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

/** A blanket that bakes: its id, its bed and the bed's support. */
export interface ClothTarget {
  id: Id;
  bedId: Id;
  support: BedSupport;
  /** BLQ2: couch throws: the couch's width (its arms are colliders). */
  couchWidth?: number;
  /** §49.2: the bake window: its start (scene s, on the 30 Hz grid; 0 = as before) and its frame count. */
  from: number;
  frames: number;
}

/** Character id → body slot (0 … MAX_BODIES − 1), in order of first appearance. */
export type SlotMap = Map<Id, number>;

const inverse = new Matrix4();
const v = new Vector3();
const scale = new Vector3();
const rotation = new Quaternion();
/** The foot proxy stops at the ball: extend it over the toes (like BL3's blanket-only feet) so toes tent the cloth. */
const TOE_EXTENSION = 0.9;

/** True when the character wears shoes or boots (they pad the foot proxies, padding.ts). */
export function wearsFootwear(character: CharacterEntity): boolean {
  const registry = useAssets.getState().registry;
  return character.outfit.items.some((item) => registry?.get(item.assetId)?.slot?.category === 'footwear');
}

/** The region (bed space) where bodies matter to the cloth: the cloth's reach plus room for arms and legs. */
function nearCloth(s: BedSupport, a: Vector3, b: Vector3, r: number): boolean {
  const halfW = s.width / 2 + s.hang + 0.35;
  const z0 = s.coverHeadZ - 0.8;
  const z1 = s.centerZ + s.length / 2 + s.hang + 0.6;
  const y1 = s.top + 1.4;
  return Math.max(a.x, b.x) + r > -halfW && Math.min(a.x, b.x) - r < halfW
    && Math.max(a.z, b.z) + r > z0 && Math.min(a.z, b.z) - r < z1
    && Math.min(a.y, b.y) - r < y1;
}

/**
 * Writes frame `f` of `out` from the scene as posed now (scene time `t`). New bodies get slots in `slots` unless
 * `assign` is false. Returns false when the bed is not mounted, or (assign false) a body near the cloth has no slot.
 */
export function recordFrame(target: ClothTarget, scene: SceneDoc, t: number, slots: SlotMap, out: BakeInputs, f: number, assign = true): boolean {
  const blanket = scene.entities[target.id];
  const bed = rootOf(target.bedId);
  if (blanket?.kind !== 'blanket' || !bed) return false;
  const p = f * PARAM_FLOATS;
  out.params[p] = blanket.cover;
  out.params[p + 1] = blanket.fold;
  out.params[p + 2] = blanket.sideLiftL;
  out.params[p + 3] = blanket.sideLiftR;
  out.params[p + 4] = blanket.leak;
  const capsBase = f * CAPSULE_SLOTS * CAPSULE_FLOATS;
  out.capsules.fill(0, capsBase, capsBase + CAPSULE_SLOTS * CAPSULE_FLOATS);
  const bumpBase = f * MAX_BUMPS * BUMP_FLOATS;
  out.bumps.fill(0, bumpBase, bumpBase + MAX_BUMPS * BUMP_FLOATS);
  const grabBase = f * MAX_BODIES * BODY_FLOATS;
  out.grabs.fill(0, grabBase, grabBase + MAX_BODIES * BODY_FLOATS);
  const source = docs.store.getState().doc;
  bed.updateWorldMatrix(true, false);
  inverse.copy(bed.matrixWorld).invert();
  bed.matrixWorld.decompose(v, rotation, scale);
  const radiusScale = 1 / Math.max(1e-6, (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3);
  const a = new Vector3();
  const b = new Vector3();
  let complete = true;
  for (const id of scene.order) {
    const e = scene.entities[id];
    if (e?.kind !== 'character' || !e.visible) continue;
    const runtime = characterRuntimes.get(id);
    if (!runtime) continue;
    const proxies = proxiesOf(e, runtime);
    // BLQ3: clothes, shoes and hair stick out past the skin-fitted proxies.
    const footwear = wearsFootwear(e);
    const bodyScale = Number.isFinite(e.body.height) && e.body.height > 0 ? e.body.height : 1;
    const local = proxies.map((px) => {
      a.set(px.a[0], px.a[1], px.a[2]).applyMatrix4(inverse);
      b.set(px.b[0], px.b[1], px.b[2]).applyMatrix4(inverse);
      if (px.id.startsWith('foot_')) b.sub(a).multiplyScalar(1 + TOE_EXTENSION).add(a);
      return { id: px.id, a: a.clone(), b: b.clone(), r: (px.radius + clothPadding(px.region, footwear) * bodyScale) * radiusScale };
    });
    if (!local.some((c) => nearCloth(target.support, c.a, c.b, c.r))) continue;
    let slot = slots.get(id);
    if (slot === undefined) {
      if (!assign) {
        complete = false;
        continue;
      }
      if (slots.size >= MAX_BODIES) continue;
      slot = slots.size;
      slots.set(id, slot);
    }
    local.slice(0, SLOTS_PER_BODY).forEach((c, k) => {
      const o = capsBase + (slot * SLOTS_PER_BODY + k) * CAPSULE_FLOATS;
      out.capsules[o] = c.a.x;
      out.capsules[o + 1] = c.a.y;
      out.capsules[o + 2] = c.a.z;
      out.capsules[o + 3] = c.b.x;
      out.capsules[o + 4] = c.b.y;
      out.capsules[o + 5] = c.b.z;
      out.capsules[o + 6] = c.r;
    });
    recordBody(out.grabs, grabBase + slot * BODY_FLOATS, local, grabWeightsAt(source, id, target.id, t));
  }
  recordGas(target.id, source, t, out.bumps, bumpBase);
  return complete;
}

type LocalProxy = { id: string; a: Vector3; b: Vector3; r: number };

/** A body's hands (proxy middles) with their grab weights and its torso frame with the wrap weight. */
function recordBody(g: Float32Array, o: number, local: readonly LocalProxy[], weights: { l: number; r: number; wrap: number }): void {
  const mid = (c: LocalProxy | undefined, at: number, w: number): void => {
    if (!c || !(w > 0)) return;
    g[at] = (c.a.x + c.b.x) / 2;
    g[at + 1] = (c.a.y + c.b.y) / 2;
    g[at + 2] = (c.a.z + c.b.z) / 2;
    g[at + 3] = w;
  };
  mid(local.find((c) => c.id === 'hand_l'), o, weights.l);
  mid(local.find((c) => c.id === 'hand_r'), o + HAND_FLOATS, weights.r);
  const pelvis = local.find((c) => c.id === 'pelvis');
  const chest = local.find((c) => c.id === 'chest');
  const t = o + 2 * HAND_FLOATS;
  if (!pelvis || !chest || !(weights.wrap > 0)) return;
  const cx = (pelvis.a.x + pelvis.b.x) / 2;
  const cy = (pelvis.a.y + pelvis.b.y) / 2;
  const cz = (pelvis.a.z + pelvis.b.z) / 2;
  g[t] = cx;
  g[t + 1] = cy;
  g[t + 2] = cz;
  g[t + 3] = pelvis.b.x - pelvis.a.x;
  g[t + 4] = pelvis.b.y - pelvis.a.y;
  g[t + 5] = pelvis.b.z - pelvis.a.z;
  g[t + 6] = chest.b.x - cx;
  g[t + 7] = chest.b.y - cy;
  g[t + 8] = chest.b.z - cz;
  g[t + 9] = weights.wrap;
}

/** BLQ2: the trapped gas entering the blanket's pockets in the frame ending at t (each fart over 0.3 s). */
function recordGas(blanketId: Id, doc: SceneDoc, t: number, bumps: Float32Array, o: number): void {
  const farts = coverGas(doc).blankets.get(blanketId)?.farts ?? [];
  farts.forEach((fart, i) => {
    const share = injectShare(fart.t, t, 1 / CLOTH_FPS);
    if (!(share > 0)) return;
    const k = o + (i % MAX_BUMPS) * BUMP_FLOATS;
    bumps[k] = fart.x;
    bumps[k + 1] = fart.z;
    bumps[k + 2] = 0.17 * Math.sqrt(Math.min(4, Math.max(0.25, fart.amount)));
    bumps[k + 3] = bumps[k + 3]! + fart.amount * share;
  });
}

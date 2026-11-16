// QR6 (SPEC §43.6): the fart performance on one built-in character's skeleton: every body block of the Additive row
// (`fartperf.<style>`, derived or converted) posed as additive offsets after the idle life (PoseController's life
// hook, before the grip overlay and the look-at), a pure function of the scene time:
//   1. the frames of the active blocks (body.ts), weighted by the block weight and its blend envelope, summed (fart
//      bodies then limited per joint, so overlapping performances stay in range; smell bodies added after);
//   2. the planted feet are recorded where the base pose put them;
//   3. bone offsets around the rest-global axes (tweaks/carried.ts), the turn toward the target (Blame, waft: the
//      target character's root, resolved live), the pelvis move in character space;
//   4. planted feet go back to where they were (two-bone IK, knees bending forward, soles kept; on tiptoe the heels
//      rise and the toes stay down), lifted or kicking feet stay free. Lying families plant nothing.
// The eye offsets (Sneaky darts, whistling) are read by the gaze (LifeRig). No React; three.js only.
import { type Bone, type Object3D, Quaternion, type Skeleton, Vector3 } from 'three';
import { applyTwoBone } from '../../interaction/ik/twoBone.ts';
import { applyCarried } from '../tweaks/carried.ts';
import type { ClipBlock } from '../timeline/model.ts';
import { isSmellClip } from '../reactions/smellBlocks.ts';
import { smellFrameAt, smellPlantsFeet } from '../reactions/sniff.ts';
import { isPerformanceClip } from './blocks.ts';
import { type BodyFrame, bodyFrameAt, limitOffsets, type PerfBody, performanceLength, turnBones } from './body.ts';
import type { Deg3 } from './poses.ts';

const SIDES = ['l', 'r'] as const;
const DEG = Math.PI / 180;
/** Ankle to the ball of the foot (m at scale 1): the tiptoe pitch keeps the ball down. */
const FOOT_LENGTH = 0.14;

const smooth = (x: number): number => {
  const u = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return u * u * (3 - 2 * u);
};

/** Weight of a block at t: its weight × the blend-in and blend-out ramps (smoothstep). */
export function blockEnvelope(b: Pick<ClipBlock, 'start' | 'length' | 'weight' | 'blendIn' | 'blendOut'>, t: number): number {
  if (t < b.start || t > b.start + b.length) return 0;
  const inW = b.blendIn > 1e-4 ? smooth((t - b.start) / b.blendIn) : 1;
  const outW = b.blendOut > 1e-4 ? smooth((b.start + b.length - t) / b.blendOut) : 1;
  return b.weight * Math.min(inW, outW);
}

export interface PerformanceSum {
  bones: Map<string, Deg3>;
  pelvis: Deg3;
  plant: { l: number; r: number };
  tiptoe: number;
  turns: Array<{ target: string; share: number }>;
  eyes: [number, number];
  weight: number;
  planted: boolean;
}

/** The summed performance of `blocks` at t (pure; null when none plays). Fart bodies are limited per joint once summed. */
export function performanceAt(blocks: readonly ClipBlock[], t: number): PerformanceSum | null {
  let sum: PerformanceSum | null = null;
  const smellBones = new Map<string, Deg3>();
  for (const b of blocks) {
    // QR7: smell reaction bodies (sniff, notice, hold, …) are posed here too.
    const body = b.fartPerf?.body ?? b.smell?.body;
    if (!body) continue;
    const w = blockEnvelope(b, t);
    if (w <= 1e-4) continue;
    const perf = b.fartPerf?.body;
    const smell = perf ? null : b.smell?.body ?? null;
    const total = perf ? performanceLength(perf) : Math.max(0.1, smell?.length ?? 1);
    const local = b.length > 1e-4 ? ((t - b.start) * total) / b.length : 0;
    const f: BodyFrame = perf ? bodyFrameAt(perf, local) : smellFrameAt(smell!, local);
    const plants = perf ? plantsFeet(perf) : smellPlantsFeet(smell!);
    sum ??= { bones: new Map(), pelvis: [0, 0, 0], plant: { l: 0, r: 0 }, tiptoe: 0, turns: [], eyes: [0, 0], weight: 0, planted: plants };
    sum.planted = sum.planted && plants;
    const into = perf ? sum.bones : smellBones;
    for (const [name, d] of Object.entries(f.bones)) {
      const cur = into.get(name) ?? [0, 0, 0];
      into.set(name, [cur[0] + d[0] * w, cur[1] + d[1] * w, cur[2] + d[2] * w]);
    }
    for (let i = 0; i < 3; i++) sum.pelvis[i] = (sum.pelvis[i] ?? 0) + (f.pelvis[i] ?? 0) * w;
    // A foot stays planted unless a block lifts it (weighted).
    sum.plant.l = Math.max(sum.plant.l, w * (1 - f.free.l));
    sum.plant.r = Math.max(sum.plant.r, w * (1 - f.free.r));
    sum.tiptoe += f.tiptoe * w;
    if (body.target && Math.abs(f.turn) > 1e-3) sum.turns.push({ target: body.target, share: f.turn * w });
    sum.eyes[0] += f.eyes[0] * w;
    sum.eyes[1] += f.eyes[1] * w;
    sum.weight = Math.max(sum.weight, w);
  }
  if (!sum) return null;
  limitOffsets(sum.bones);
  for (const [name, d] of smellBones) {
    const cur = sum.bones.get(name) ?? [0, 0, 0];
    sum.bones.set(name, [cur[0] + d[0], cur[1] + d[1], cur[2] + d[2]]);
  }
  return sum;
}

/** Families whose feet stay where the base pose put them (lying ones move freely). */
const plantsFeet = (body: Pick<PerfBody, 'family'>): boolean => body.family === 'stand' || body.family === 'sit' || body.family === 'kneel' || body.family === 'box';

const UP = new Vector3(0, 1, 0);
const va = new Vector3();
const vb = new Vector3();
const vc = new Vector3();
const qa = new Quaternion();
const qb = new Quaternion();

export class FartRig {
  private blocks: ClipBlock[] = [];
  private readonly bones = new Map<string, Bone>();
  private targetAt: ((id: string, out: Vector3) => Vector3 | null) | null = null;
  private readonly ankles = { l: new Vector3(), r: new Vector3() };
  private readonly feet = { l: new Quaternion(), r: new Quaternion() };
  /** Eye offsets of the last apply (degrees: yaw + = left, pitch + = down). */
  eyes: [number, number] = [0, 0];
  /** QA: the last summed frame. */
  last: PerformanceSum | null = null;

  constructor(skeleton: Skeleton, private readonly rest: ReadonlyMap<string, Quaternion>) {
    for (const bone of skeleton.bones) this.bones.set(bone.name, bone);
  }

  /** The body blocks (the Additive row's `fartperf.` blocks); returns true when they changed. */
  setBlocks(blocks: readonly ClipBlock[]): boolean {
    const next = blocks.filter((b) => (isPerformanceClip(b.clipId) && b.fartPerf?.body) || (isSmellClip(b.clipId) && b.smell?.body));
    const same = next.length === this.blocks.length && next.every((b, i) => b === this.blocks[i]);
    this.blocks = next;
    return !same;
  }

  /** Resolves a target character's world position (its root; null when missing). */
  setTargets(fn: ((id: string, out: Vector3) => Vector3 | null) | null): void {
    this.targetAt = fn;
  }

  get hasBlocks(): boolean {
    return this.blocks.length > 0;
  }

  /** Poses the performance at scene time t on the already posed skeleton. */
  apply(t: number, root: Object3D): void {
    this.eyes = [0, 0];
    this.last = null;
    if (!this.blocks.length) return;
    const sum = performanceAt(this.blocks, t);
    this.last = sum;
    if (!sum) return;
    this.eyes = [sum.eyes[0], sum.eyes[1]];
    root.updateMatrixWorld(true);
    const scale = root.getWorldScale(vc).x || 1;
    const planted = sum.planted;
    if (planted) {
      for (const side of SIDES) {
        const foot = this.bones.get(`foot_${side}`);
        if (!foot) continue;
        foot.getWorldPosition(this.ankles[side]);
        foot.getWorldQuaternion(this.feet[side]);
      }
    }
    for (const [name, deg] of sum.bones) {
      const bone = this.bones.get(name);
      if (bone) applyCarried(bone.quaternion, this.rest.get(name), deg);
    }
    // Blame and waft: turn toward the target character (live position; spread over the spine, neck and head).
    for (const turn of sum.turns) {
      const p = this.targetAt?.(turn.target, va);
      if (!p) continue;
      const local = root.worldToLocal(vb.copy(p));
      const yaw = Math.atan2(local.x, local.z) / DEG;
      for (const [name, d] of turnBones(yaw * turn.share)) {
        const bone = this.bones.get(name);
        if (bone) applyCarried(bone.quaternion, this.rest.get(name), d);
      }
    }
    const pelvis = this.bones.get('pelvis');
    const [x, y, z] = sum.pelvis;
    if (pelvis?.parent && Math.abs(x) + Math.abs(y) + Math.abs(z) > 1e-6) {
      pelvis.parent.updateWorldMatrix(true, false);
      const delta = va.set(x, y, z).multiplyScalar(scale).applyQuaternion(root.getWorldQuaternion(qa));
      const world = pelvis.getWorldPosition(vb).add(delta);
      pelvis.position.copy(pelvis.parent.worldToLocal(world));
    }
    root.updateMatrixWorld(true);
    if (!planted) return;
    const e = root.matrixWorld.elements;
    const forward = vc.set(e[8] ?? 0, e[9] ?? 0, e[10] ?? 1).normalize();
    const left = new Vector3(e[0] ?? 1, e[1] ?? 0, e[2] ?? 0).normalize();
    const lift = sum.tiptoe * scale;
    for (const side of SIDES) {
      const w = sum.plant[side];
      if (w <= 1e-3) continue;
      const thigh = this.bones.get(`thigh_${side}`);
      const calf = this.bones.get(`calf_${side}`);
      const foot = this.bones.get(`foot_${side}`);
      if (!thigh || !calf || !foot) continue;
      const target = this.ankles[side].clone().addScaledVector(UP, lift);
      const knee = calf.getWorldPosition(new Vector3()).addScaledVector(forward, 0.4 * scale);
      applyTwoBone(thigh, calf, foot, [target.x, target.y, target.z], w, { pole: [knee.x, knee.y, knee.z] });
      // Soles where they were (toes down on tiptoe), blended by the plant weight.
      const pitch = lift > 0 ? Math.asin(Math.min(1, lift / (FOOT_LENGTH * scale))) : 0;
      const wanted = qb.setFromAxisAngle(left, pitch).multiply(this.feet[side]);
      const current = foot.getWorldQuaternion(new Quaternion());
      const blended = current.slerp(wanted, w);
      const parent = foot.parent ? foot.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
      foot.quaternion.copy(parent.invert().multiply(blended)).normalize();
      foot.updateMatrixWorld(true);
    }
    root.updateMatrixWorld(true);
  }
}

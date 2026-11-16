// QR3 (SPEC §43.3): the motion polish on a posed skeleton (three.js; driven by mixer/PoseController.ts every
// update). Everything is a pure function of the scene time: extra evaluations of the same layered pose at other
// times (through `evalAt`) give the inertial differences at blend boundaries (cached per boundary until an input
// changes) and the pose 0.1 s ago for the overlapping action. Steps per update:
//   prepare(t)    before the main evaluation: missing boundary decays, the overlap's earlier pose;
//   afterMixer(t) the inertial offsets on the fresh mixer pose, then the overlap's "now";
//   afterTweaks   posture offsets, anticipation / overshoot and the overlap filter, after correctives and tweaks.
import { type AnimationClip, type Bone, Quaternion, type Skeleton } from 'three';
import { blockSpans, stepSides } from '../timeline/crossfade.ts';
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';
import { applyCarried } from '../tweaks/carried.ts';
import {
  COUNTER_CAP, type ClipSignature, counterWeight, eventWindow, LYING_GAIN, type MoveClip, type MoveEvent, moveEvents, OVERSHOOT_CAP,
  overshootWeight, RESTING_ARM_BONES, scaledVector, SIGNATURE_BONES, signatureWindow,
} from './anticipation.ts';
import {
  activeBoundaries, axisAngle, blendsInertially, type Boundary, boundaries, type BoundarySpan, type Decay, decayOf, inertialize,
  quatDiff, rotationVector,
} from './inertial.ts';
import { OVERLAP_CHAIN, OVERLAP_DELTA, overlapLocals } from './overlap.ts';
import { type PostureDef, postureOffsets, scaledPosture } from './posture.ts';
import { DEFAULT_POLISH, type PolishSettings } from './settings.ts';

type Quat = [number, number, number, number];
type Layers = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** Evaluates the layered pose (mixer only) at clip time `t` with the block envelopes read at `envelopeT`. */
export type EvalAt = (t: number, envelopeT: number, dt: number) => void;

const EPS = 1e-4;
const H = 1 / 30;
const ACTION_LAYERS: readonly TimelineLayer[] = ['base', 'upper', 'head', 'additive'];
/** Overlap runs around block starts and ends (not through steady loops), with 0.2 s ramps. */
const WINDOW_PAD = 0.6;
const WINDOW_RAMP = 0.2;

interface BoundaryDecay {
  boundary: Boundary;
  bones: Array<{ index: number; decay: Decay }>;
  pelvis: Decay | null;
}

const Q = new Quaternion();
const D = new Quaternion();

/** A quaternion track's value at `time` (linear keys, slerped). */
function sampleQuat(track: { times: ArrayLike<number>; values: ArrayLike<number> }, time: number): Quat {
  const times = track.times;
  const n = times.length;
  const v = track.values as Float32Array;
  if (n === 0) return [0, 0, 0, 1];
  if (time <= times[0]! || n === 1) return [v[0]!, v[1]!, v[2]!, v[3]!];
  if (time >= times[n - 1]!) return [v[(n - 1) * 4]!, v[(n - 1) * 4 + 1]!, v[(n - 1) * 4 + 2]!, v[(n - 1) * 4 + 3]!];
  let i = 0;
  while (i + 1 < n && times[i + 1]! <= time) i++;
  const u = (time - times[i]!) / Math.max(1e-9, times[i + 1]! - times[i]!);
  const dst = [0, 0, 0, 0];
  Quaternion.slerpFlat(dst, 0, v as unknown as number[], i * 4, v as unknown as number[], (i + 1) * 4, u);
  return [dst[0]!, dst[1]!, dst[2]!, dst[3]!];
}

/** A clip's signature (its first and last motion per upper-body bone), from its quaternion tracks. */
export function clipSignature(clip: AnimationClip): ClipSignature {
  const d = clip.duration;
  const w = signatureWindow(d);
  const start: Array<[string, [number, number, number]]> = [];
  const end: Array<[string, [number, number, number]]> = [];
  for (const bone of SIGNATURE_BONES) {
    const track = clip.tracks.find((t) => t.name === `${bone}.quaternion`);
    if (!track || track.times.length < 2) continue;
    // Local motion q(a)⁻¹ · q(b) (applied on the right of the pose): quatDiff(a⁻¹, b⁻¹) = a⁻¹ · b.
    const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
    start.push([bone, rotationVector(quatDiff(inverse(sampleQuat(track, 0)), inverse(sampleQuat(track, w))))]);
    end.push([bone, rotationVector(quatDiff(inverse(sampleQuat(track, d - w)), inverse(sampleQuat(track, d))))]);
  }
  return { start, end };
}

export class PolishRig {
  private readonly bones: readonly Bone[];
  private readonly index = new Map<string, number>();
  private readonly pelvis: Bone | null;
  private settings: PolishSettings = { ...DEFAULT_POLISH };
  private def: PostureDef = scaledPosture('neutral', 1);
  private layers: Layers | null = null;
  private fps = 30;
  private bounds: Boundary[] = [];
  private readonly decays = new Map<number, BoundaryDecay>();
  private events: MoveEvent[] = [];
  private windows: Array<[number, number]> = [];
  private readonly signatures = new WeakMap<AnimationClip, ClipSignature>();
  private revision = -1;
  private readonly before = new Map<string, Quat>();
  private readonly now = new Map<string, Quat>();
  private overlapWeight = 0;

  constructor(skeleton: Skeleton, private readonly rest: ReadonlyMap<string, Quaternion>) {
    this.bones = skeleton.bones;
    skeleton.bones.forEach((b, i) => this.index.set(b.name, i));
    this.pelvis = skeleton.bones.find((b) => b.name === 'pelvis') ?? null;
  }

  get polish(): PolishSettings {
    return this.settings;
  }

  /** The posture style scaled by its amount (timing, amplitude and offsets). */
  get posture(): PostureDef {
    return this.def;
  }

  setSettings(settings: PolishSettings): void {
    this.settings = settings;
    this.def = scaledPosture(settings.posture, settings.postureAmount);
    this.rebuild();
  }

  /** The character's blocks (derived ones included) and the clip facts the move events need. */
  setTimeline(layers: Layers | null | undefined, fps: number, clip: MoveClip): void {
    this.layers = layers ?? null;
    this.fps = fps;
    this.events = moveEvents(layers, clip);
    this.rebuild();
  }

  /** True when a block blends inertially (the per-block mode, else the character's setting). */
  inertial = (block: ClipBlock): boolean => blendsInertially(block, this.settings.inertial);

  private rebuild(): void {
    const spans: BoundarySpan[] = [];
    const windows: Array<[number, number]> = [];
    for (const layer of ACTION_LAYERS) {
      const blocks = this.layers?.[layer];
      if (!blocks?.length) continue;
      const list = blockSpans(blocks, this.fps);
      const steps = stepSides(list, this.inertial);
      list.forEach((s, i) => {
        spans.push({ block: s.block, start: s.start, end: s.end, fadeIn: s.fadeIn, fadeOut: s.fadeOut, inertialIn: steps[i]!.in, inertialOut: steps[i]!.out });
        if (layer === 'additive') return;
        // Around a block's start and end, and through a one-shot.
        if (s.block.loop) {
          windows.push([s.start - WINDOW_PAD / 2, s.start + s.fadeIn + WINDOW_PAD], [s.end - s.fadeOut - WINDOW_PAD / 2, s.end + WINDOW_PAD]);
        } else windows.push([s.start - WINDOW_PAD / 2, s.end + WINDOW_PAD]);
      });
    }
    this.bounds = boundaries(spans);
    this.windows = windows;
    this.decays.clear();
  }

  /** Inputs of the cached decays changed (clips, body, Pose-tab clip, walk times): they are measured again. */
  invalidate(revision: number): void {
    if (revision === this.revision) return;
    this.revision = revision;
    this.decays.clear();
  }

  /** Before the main evaluation: decays of the boundaries running at t (and t − 0.1 s), the overlap's earlier pose. */
  prepare(t: number, evalAt: EvalAt, cache: boolean): void {
    if (!cache) this.decays.clear();
    this.overlapWeight = this.settings.overlap > 0 ? this.windowWeight(t) * this.settings.overlap * this.def.overlap : 0;
    const times = this.overlapWeight > 0 ? [t, t - OVERLAP_DELTA] : [t];
    for (const time of times) {
      for (const b of activeBoundaries(this.bounds, time)) if (!this.decays.has(b.t)) this.decays.set(b.t, this.measure(b, evalAt));
    }
    if (this.overlapWeight > 0) {
      evalAt(t - OVERLAP_DELTA, t - OVERLAP_DELTA, 0);
      this.applyInertial(t - OVERLAP_DELTA);
      this.captureChain(this.before);
    }
  }

  /** After the main evaluation: the inertial offsets, then the overlap's "now". */
  afterMixer(t: number): void {
    this.applyInertial(t);
    if (this.overlapWeight > 0) this.captureChain(this.now);
  }

  /** After correctives and tweaks: posture offsets (by the base posture share), anticipation, overlap. */
  afterTweaks(t: number, postureShare: number, clipOf: (clipId: string) => AnimationClip | undefined): void {
    for (const [name, degrees] of postureOffsets(this.def, postureShare)) {
      const i = this.index.get(name);
      if (i !== undefined) applyCarried(this.bones[i]!.quaternion, this.rest.get(name), degrees);
    }
    // Follow-up #44: the share is 0 only on a lying base (posture.ts postureShare).
    this.applyAnticipation(t, clipOf, postureShare <= 1e-4);
    if (this.overlapWeight > 0) {
      for (const [name, local] of overlapLocals(this.now, this.before, this.overlapWeight)) {
        const i = this.index.get(name);
        const now = this.now.get(name);
        if (i === undefined || !now) continue;
        // The change the filter makes to the mixer pose, on top of whatever came after it.
        D.set(-now[0], -now[1], -now[2], now[3]).multiply(Q.set(local[0], local[1], local[2], local[3]));
        this.bones[i]!.quaternion.multiply(D).normalize();
      }
    }
  }

  private windowWeight(t: number): number {
    let w = 0;
    for (const [a, b] of this.windows) {
      if (t < a || t > b) continue;
      w = Math.max(w, Math.min(1, (t - a) / WINDOW_RAMP, (b - t) / WINDOW_RAMP));
      if (w >= 1) break;
    }
    return w;
  }

  private captureChain(into: Map<string, Quat>): void {
    for (const [name] of OVERLAP_CHAIN) {
      const i = this.index.get(name);
      if (i === undefined) continue;
      const q = this.bones[i]!.quaternion;
      into.set(name, [q.x, q.y, q.z, q.w]);
    }
  }

  private capture(): { q: Float32Array; p: [number, number, number] } {
    const q = new Float32Array(this.bones.length * 4);
    this.bones.forEach((b, i) => {
      q[i * 4] = b.quaternion.x;
      q[i * 4 + 1] = b.quaternion.y;
      q[i * 4 + 2] = b.quaternion.z;
      q[i * 4 + 3] = b.quaternion.w;
    });
    const p = this.pelvis?.position;
    return { q, p: p ? [p.x, p.y, p.z] : [0, 0, 0] };
  }

  /** The pose difference across a boundary (outgoing − incoming) and its velocity, per bone. */
  private measure(b: Boundary, evalAt: EvalAt): BoundaryDecay {
    evalAt(b.t, b.t - EPS, 0);
    const a = this.capture();
    evalAt(b.t, b.t + EPS, 0);
    const c = this.capture();
    evalAt(b.t - H, b.t - EPS, 0);
    const a2 = this.capture();
    evalAt(b.t - H, b.t + EPS, 0);
    const c2 = this.capture();
    const bones: BoundaryDecay['bones'] = [];
    const at = (buf: Float32Array, i: number): Quat => [buf[i * 4]!, buf[i * 4 + 1]!, buf[i * 4 + 2]!, buf[i * 4 + 3]!];
    for (let i = 0; i < this.bones.length; i++) {
      const now = rotationVector(quatDiff(at(a.q, i), at(c.q, i)));
      const earlier = rotationVector(quatDiff(at(a2.q, i), at(c2.q, i)));
      const decay = decayOf(now, earlier, H);
      if (decay && decay.x0 > 1e-4) bones.push({ index: i, decay });
    }
    const dp: [number, number, number] = [a.p[0] - c.p[0], a.p[1] - c.p[1], a.p[2] - c.p[2]];
    const dp2: [number, number, number] = [a2.p[0] - c2.p[0], a2.p[1] - c2.p[1], a2.p[2] - c2.p[2]];
    return { boundary: b, bones, pelvis: decayOf(dp, dp2, H) };
  }

  private applyInertial(t: number): void {
    for (const b of activeBoundaries(this.bounds, t)) {
      const entry = this.decays.get(b.t);
      if (!entry) continue;
      const tau = t - b.t;
      for (const { index, decay } of entry.bones) {
        const angle = inertialize(decay.x0, decay.v0, b.length, tau);
        if (Math.abs(angle) < 1e-6) continue;
        const [x, y, z, w] = axisAngle(decay.axis, angle);
        this.bones[index]!.quaternion.premultiply(Q.set(x, y, z, w)).normalize();
      }
      const p = entry.pelvis;
      if (p && this.pelvis) {
        const d = inertialize(p.x0, p.v0, b.length, tau);
        this.pelvis.position.x += p.axis[0] * d;
        this.pelvis.position.y += p.axis[1] * d;
        this.pelvis.position.z += p.axis[2] * d;
      }
    }
  }

  private applyAnticipation(t: number, clipOf: (clipId: string) => AnimationClip | undefined, lying: boolean): void {
    const amount = this.settings.anticipation * this.def.anticipation * (lying ? LYING_GAIN : 1);
    if (!(amount > 0)) return;
    for (const e of this.events) {
      const [a, b] = eventWindow(e, this.def.windup);
      if (t < a || t > b) continue;
      const pre = counterWeight(e.start, t, this.def.windup) * amount * e.weight;
      const post = overshootWeight(e.end, t) * amount * e.weight;
      if (pre === 0 && post === 0) continue;
      const clip = clipOf(e.clipId);
      if (!clip) continue;
      let sig = this.signatures.get(clip);
      if (!sig) {
        sig = clipSignature(clip);
        this.signatures.set(clip, sig);
      }
      if (pre !== 0) this.rotateBy(sig.start, pre, COUNTER_CAP, lying);
      if (post !== 0) this.rotateBy(sig.end, post, OVERSHOOT_CAP, lying);
    }
  }

  /** Rotates the bones by their signature vectors × w (capped); `lying` leaves the resting shoulders and arms. */
  private rotateBy(list: ClipSignature['start'], w: number, cap: number, lying: boolean): void {
    for (const [name, v] of list) {
      const i = this.index.get(name);
      if (i === undefined || (lying && RESTING_ARM_BONES.has(name))) continue;
      const r = scaledVector(v, w, cap);
      const angle = Math.hypot(r[0], r[1], r[2]);
      if (angle < 1e-6) continue;
      const [x, y, z, qw] = axisAngle([r[0] / angle, r[1] / angle, r[2] / angle], angle);
      this.bones[i]!.quaternion.multiply(Q.set(x, y, z, qw)).normalize();
    }
  }
}


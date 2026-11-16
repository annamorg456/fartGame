// QR4 (SPEC §43.4): the life and gaze layers on one built-in character's skeleton, a pure function of the scene time
// and the inputs. Called by the runtime (CharacterBuilder.update):
//   applyBody   (inside PoseController.update, after the layers, posture, struggle; before the grip and the look-at)
//               the idle life offsets (idle.ts), ducked under keyed blocks and reactions (pool.ts duckAt); lying, the
//               legs then swing back about the hips so the ankles stay where the clip put them (follow-up #44: the
//               lying shift's pelvis rise and roll carried the legs and lifted one heel about 2 cm off the floor);
//   fingers     (after the hand layer) the finger fidgets of the last applyBody;
//   applyGaze   (after the talk nods) the speaker look (eyes first, the head EYE_LEAD_S later), the glance and aversion
//               share of the head (follow-up #44: a head inside a head box then turned back within BOXED_HEAD_YAW),
//               then each eye aimed at the focus point (convergence) plus the gaze offsets;
//   blink       the state-dependent blinks (blinks.ts) with the blinks on big gaze shifts.
// No React; three.js only.
import { type Bone, type Matrix4, type Object3D, Quaternion, type Skeleton, Vector3 } from 'three';
import type { EyeGaze, EyeSide } from '../../character/head/eyeGaze.ts';
import { applyLookAt, limitHeadYaw, type LookRig } from '../lookAt/lookAt.ts';
import { applyCarried } from '../tweaks/carried.ts';
import { type BlinkState, lifeBlinkAt } from './blinks.ts';
import {
  attentionRamp, clampEyes, EYE_LEAD_S, type GazeFrame, gazeAt, quickBlink, TURN_BLINK_DEG, vergenceDeg, type YawPitchDeg,
} from './gaze.ts';
import { idleLife, type LifePosture } from './idle.ts';
import { duckAt, sinceReaction, type Span } from './pool.ts';
import { DEFAULT_LIFE, type LifeSettings } from './settings.ts';

const DEG = Math.PI / 180;
const AHEAD_M = 2.5;
const ZERO5 = [0, 0, 0, 0, 0] as const;

export interface SpeakerSpan extends Span {
  /** The speaking character. */
  id: string;
}

/** What the view derives from the document for one character (changes rarely). */
export interface LifePlan {
  busy: readonly Span[];
  speakers: readonly SpeakerSpan[];
  thinking: readonly Span[];
  embarrassed: readonly Span[];
  /** The Pose tab plays a thinking or embarrassed clip (0–1). */
  poseMood: { thinking: number; embarrassed: number };
  /** Follow-up #44: spans with the head inside a head box (every head turn then stays within BOXED_HEAD_YAW). */
  headInside?: readonly Span[];
}

/** Follow-up #44: the largest head yaw from the chest (degrees) with the head inside a head box (its notch and walls). */
export const BOXED_HEAD_YAW = 20;

export const EMPTY_LIFE_PLAN: LifePlan = { busy: [], speakers: [], thinking: [], embarrassed: [], poseMood: { thinking: 0, embarrassed: 0 } };

export interface LifeBodyContext {
  posture: LifePosture | null;
  walking: number;
  root: Object3D;
}

export interface LifeGazeContext {
  /** The Pose tab's look-at point (world), or null. */
  look: Vector3 | null;
  talking: boolean;
  /** Embarrassed expression weight now (0–1). */
  embarrassed: number;
  /** QR6: extra eye offsets (degrees: yaw + = left, pitch + = down) from a fart performance. */
  extraEyes?: readonly [number, number];
  /** QR7 (§43.7): crossed eyes, degrees each eye turns inward (comic smell extra). */
  cross?: number;
}

export interface LifeBlinkContext {
  talkingAt: (t: number) => boolean;
  embarrassedAt: (t: number) => number;
  staring: boolean;
  /** Tired posture (0–1). */
  tired: number;
  /** Shy posture (0–1). */
  shy: number;
}

/** Maps a clip posture to the life posture (kneeling and stacked count as their closest family). */
export function lifePosture(posture: string | undefined): LifePosture | null {
  if (!posture) return null;
  if (posture === 'stand' || posture === 'stacked') return 'stand';
  if (posture === 'sit') return 'sit';
  if (posture.startsWith('lie')) return 'lie';
  return null;
}

const qa = new Quaternion();
const qb = new Quaternion();
const qc = new Quaternion();
const va = new Vector3();
const vb = new Vector3();
const vc = new Vector3();

/**
 * Follow-up #44: a lying pelvis on its side, not its back or front: the character's forward axis, carried by the
 * posed pelvis, lies within 30° of level (on the back it points up, on the front down).
 */
export function lyingOnSide(pelvis: Bone, rest: Quaternion | undefined): boolean {
  if (!rest) return false;
  pelvis.updateWorldMatrix(true, false);
  const carried = pelvis.getWorldQuaternion(qa).multiply(qb.copy(rest).invert());
  return Math.abs(va.set(0, 0, 1).applyQuaternion(carried).y) < 0.5;
}

/** Strongest weight of spans at t (0.3 s ramps). */
function spanWeight(spans: readonly Span[], t: number): number {
  return spans.length ? 1 - duckAt(spans, t) : 0;
}

/**
 * Follow-up #44: swings each leg about its hip (the thigh turns in world space) so its ankle returns to `planted`, the
 * world position it had before the idle offsets moved the pelvis. Lying, the heels then stay on what they rest on.
 */
export function replantLegs(legs: ReadonlyArray<{ thigh: Bone; foot: Bone; planted: Vector3 }>): void {
  for (const { thigh, foot, planted } of legs) {
    const parent = thigh.parent;
    if (!parent) continue;
    thigh.updateWorldMatrix(true, true);
    const hip = thigh.getWorldPosition(va);
    const now = foot.getWorldPosition(vb).sub(hip);
    const want = vc.copy(planted).sub(hip);
    if (now.lengthSq() < 1e-10 || want.lengthSq() < 1e-10) continue;
    qa.setFromUnitVectors(now.normalize(), want.normalize());
    parent.getWorldQuaternion(qb);
    // World turn Q on a bone under parent P: local' = (P⁻¹ · Q · P) · local.
    thigh.quaternion.premultiply(qc.copy(qb).invert().multiply(qa).multiply(qb)).normalize();
    thigh.updateMatrixWorld(true);
  }
}

export class LifeRig {
  private settings: LifeSettings = { ...DEFAULT_LIFE };
  private plan: LifePlan = EMPTY_LIFE_PLAN;
  private fingers: { l: readonly number[]; r: readonly number[] } = { l: ZERO5, r: ZERO5 };
  private readonly bones = new Map<string, Bone>();
  private readonly legs: Array<{ thigh: Bone; foot: Bone; planted: Vector3 }> = [];
  private readonly look: LookRig | null;
  private readonly headIndex: number;
  private speakerAt: ((id: string, out: Vector3) => Vector3 | null) | null = null;
  private turnBlink = 0;
  /** Last gaze frame (QA). */
  last: { gaze: GazeFrame | null; duck: number; eyes: Record<EyeSide, YawPitchDeg> } = {
    gaze: null, duck: 1, eyes: { l: { yaw: 0, pitch: 0 }, r: { yaw: 0, pitch: 0 } },
  };

  constructor(private readonly skeleton: Skeleton, private readonly rest: ReadonlyMap<string, Quaternion>, private readonly seed: number,
    private readonly eyes: EyeGaze | null) {
    for (const bone of skeleton.bones) this.bones.set(bone.name, bone);
    const [chest, neck, head] = ['spine_03', 'neck_01', 'head'].map((n) => this.bones.get(n));
    const chestRest = rest.get('spine_03');
    const headRest = rest.get('head');
    this.look = chest && neck && head && chestRest && headRest ? { chest, neck, head, chestRest, headRest } : null;
    this.headIndex = head ? skeleton.bones.indexOf(head) : -1;
    for (const side of ['l', 'r'] as const) {
      const thigh = this.bones.get(`thigh_${side}`);
      const foot = this.bones.get(`foot_${side}`);
      if (thigh && foot) this.legs.push({ thigh, foot, planted: new Vector3() });
    }
  }

  setSettings(settings: LifeSettings): void {
    this.settings = settings;
  }

  get life(): LifeSettings {
    return this.settings;
  }

  setPlan(plan: LifePlan, speakerAt: ((id: string, out: Vector3) => Vector3 | null) | null): void {
    this.plan = plan;
    this.speakerAt = speakerAt;
  }

  /** The idle life offsets on the posed skeleton (before the look-at). */
  applyBody(t: number, ctx: LifeBodyContext): void {
    this.fingers = { l: ZERO5, r: ZERO5 };
    if (!this.settings.idle) return;
    const duck = duckAt(this.plan.busy, t);
    this.last.duck = duck;
    const pelvis = this.bones.get('pelvis');
    const onSide = ctx.posture === 'lie' && duck > 1e-4 && !!pelvis && lyingOnSide(pelvis, this.rest.get('pelvis'));
    const frame = idleLife({ seed: this.seed, t, liveliness: this.settings.liveliness, posture: ctx.posture, weight: duck, walking: ctx.walking, onSide });
    // Lying: where the clip put the ankles, kept through the shift (replantLegs below).
    const lying = ctx.posture === 'lie' && frame.bones.length > 0;
    if (lying) {
      for (const leg of this.legs) {
        leg.foot.updateWorldMatrix(true, false);
        leg.foot.getWorldPosition(leg.planted);
      }
    }
    for (const [name, deg] of frame.bones) {
      const bone = this.bones.get(name);
      if (bone) applyCarried(bone.quaternion, this.rest.get(name), deg);
    }
    const [x, y, z] = frame.pelvis;
    if (pelvis?.parent && Math.abs(x) + Math.abs(y) + Math.abs(z) > 1e-6) {
      ctx.root.updateWorldMatrix(true, false);
      pelvis.parent.updateWorldMatrix(true, false);
      const scale = ctx.root.getWorldScale(vb).x;
      const delta = va.set(x, y, z).multiplyScalar(scale).applyQuaternion(ctx.root.getWorldQuaternion(qa));
      const world = pelvis.getWorldPosition(vb).add(delta);
      pelvis.position.copy(pelvis.parent.worldToLocal(world));
    }
    if (lying) replantLegs(this.legs);
    this.fingers = frame.fingers;
  }

  /** Finger fidgets of the last applyBody (degrees per finger). */
  fingerCurls(side: EyeSide): readonly number[] {
    return this.fingers[side];
  }

  /** Speaker look, the head share of the gaze and the eyes. Returns nothing; `turnBlink` holds the shift blink. */
  applyGaze(t: number, ctx: LifeGazeContext): void {
    this.turnBlink = 0;
    const s = this.settings;
    const rig = this.look;
    if (!rig || (!s.gaze && !s.speakers)) {
      this.limitBoxedHead(t);
      this.setEyes({ yaw: 0, pitch: 0 }, { yaw: 0, pitch: 0 });
      return;
    }
    rig.head.updateWorldMatrix(true, false);
    // Someone else talking: the eyes go first, the head follows EYE_LEAD_S later (only without a Pose-tab look-at).
    let attend = 0;
    let speaker: Vector3 | null = null;
    if (s.speakers && !ctx.look && this.speakerAt) {
      let best: { span: SpeakerSpan; w: number } | null = null;
      for (const span of this.plan.speakers) {
        const w = attentionRamp(span.start, span.end, t, 0, 0.12);
        if (w > (best?.w ?? 0)) best = { span, w };
      }
      if (best) speaker = this.speakerAt(best.span.id, new Vector3());
      if (best && speaker) {
        attend = best.w;
        const head = attentionRamp(best.span.start, best.span.end, t, EYE_LEAD_S, 0.4);
        const before = this.aim('l', speaker);
        if (Math.hypot(before.yaw, before.pitch) > TURN_BLINK_DEG) this.turnBlink = Math.max(this.turnBlink, quickBlink(t - best.span.start + 0.01));
        if (head > 1e-3) {
          applyLookAt(rig, speaker, head * 0.85);
          rig.head.updateWorldMatrix(true, false);
        }
      }
    }
    const gaze = s.gaze ? gazeAt(this.seed, t, {
      liveliness: s.liveliness, staring: !!ctx.look, talking: ctx.talking,
      thinking: Math.max(this.plan.poseMood.thinking, spanWeight(this.plan.thinking, t)),
      embarrassed: Math.max(this.plan.poseMood.embarrassed, spanWeight(this.plan.embarrassed, t), ctx.embarrassed),
      attending: attend,
    }) : null;
    this.last.gaze = gaze;
    if (gaze) {
      this.turnBlink = Math.max(this.turnBlink, gaze.blink);
      // The head's share of glances and aversion: 40 % neck, 60 % head, around their own rest axes.
      if (Math.abs(gaze.head.yaw) + Math.abs(gaze.head.pitch) > 1e-3) {
        applyCarried(rig.neck.quaternion, this.rest.get('neck_01'), [gaze.head.pitch * 0.4, gaze.head.yaw * 0.4, 0]);
        applyCarried(rig.head.quaternion, this.rest.get('head'), [gaze.head.pitch * 0.6, gaze.head.yaw * 0.6, 0]);
        rig.neck.updateMatrixWorld(true);
      }
    }
    this.limitBoxedHead(t);
    // Each eye: the focus point (look-at, speaker, else a point ahead), then the gaze offsets.
    const focus = ctx.look ?? speaker;
    const own = gaze?.eyes ?? { yaw: 0, pitch: 0 };
    // QR6: a fart performance's eye darts (Sneaky, whistling) on top.
    const offset = { yaw: own.yaw + (ctx.extraEyes?.[0] ?? 0), pitch: own.pitch + (ctx.extraEyes?.[1] ?? 0) };
    const side = (e: EyeSide): YawPitchDeg => {
      const ahead = { yaw: (e === 'l' ? -1 : 1) * vergenceDeg(AHEAD_M), pitch: 0 };
      const aimed = focus ? this.aim(e, focus) : ahead;
      const w = ctx.look ? 1 : attend;
      const inward = (e === 'l' ? -1 : 1) * (ctx.cross ?? 0);
      return clampEyes({
        yaw: ahead.yaw + (aimed.yaw - ahead.yaw) * w + offset.yaw + inward,
        pitch: ahead.pitch + (aimed.pitch - ahead.pitch) * w + offset.pitch,
      });
    };
    this.setEyes(side('l'), side('r'));
  }

  /** Eyelid closure at t: state blinks (or the fixed B6 blinks via `fallback`) and the gaze-shift blink. */
  blink(t: number, ctx: LifeBlinkContext, fallback: () => number): number {
    if (!this.settings.blinks) return Math.max(fallback(), this.turnBlink);
    const busy = this.plan.busy;
    const stateAt = (at: number): BlinkState => {
      const since = sinceReaction(busy, at);
      return {
        talking: ctx.talkingAt(at) ? 1 : 0,
        nervous: Math.min(1, ctx.embarrassedAt(at) + 0.4 * ctx.shy),
        staring: ctx.staring && !ctx.talkingAt(at) ? 1 : 0,
        tired: ctx.tired,
        relieved: since >= 0.2 && since < 1.8 ? 1 : 0,
      };
    };
    return Math.max(lifeBlinkAt(this.seed, t, stateAt), this.turnBlink);
  }

  /**
   * Follow-up #44: with the head inside a head box, after every head motion (the clips, talk nods, the speaker look and
   * the glances), the head turns back to within BOXED_HEAD_YAW of the chest (its face would push into the box walls).
   */
  private limitBoxedHead(t: number): void {
    const rig = this.look;
    if (!rig || !this.plan.headInside?.some((s) => t >= s.start && t < s.end)) return;
    limitHeadYaw(rig, BOXED_HEAD_YAW);
    rig.neck.updateMatrixWorld(true);
  }

  /** Yaw/pitch (degrees, head rest frame) of eye `e` toward a world point. */
  private aim(e: EyeSide, target: Vector3): YawPitchDeg {
    const head = this.look?.head;
    const rest = this.rest.get('head');
    const inverse: Matrix4 | undefined = this.skeleton.boneInverses[this.headIndex];
    if (!head || !rest || !this.eyes || !inverse) return { yaw: 0, pitch: 0 };
    const center = va.copy(this.eyes.centers[e]).applyMatrix4(inverse).applyMatrix4(head.matrixWorld);
    const carried = head.getWorldQuaternion(qa).multiply(qb.copy(rest).invert());
    const dir = vb.copy(target).sub(center).applyQuaternion(carried.invert());
    if (dir.lengthSq() < 1e-8) return { yaw: 0, pitch: 0 };
    return { yaw: Math.atan2(dir.x, dir.z) / DEG, pitch: Math.atan2(-dir.y, Math.hypot(dir.x, dir.z)) / DEG };
  }

  private setEyes(l: YawPitchDeg, r: YawPitchDeg): void {
    this.last.eyes = { l, r };
    this.eyes?.set(l, r);
  }
}

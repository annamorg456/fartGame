// QR3 (SPEC §43.3): anticipation and follow-through. Before a big move (a one-shot Base or Upper block: reactions,
// stand-ups, sit-downs, the derived transitions) the upper body makes a short counter-move against the clip's own
// first motion, released as the move starts; after the clip lands it carries on a little past its last motion and
// settles back (a damped overshoot). The directions come from the clip itself (its signature: per bone, the local
// rotation over its first and its last half second). Lying, the arms keep still and the trunk moves a fifth as much.
// Pure: events from the blocks, weights from time.
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';

type Vec3 = [number, number, number];

/** Bones whose motion the signature records (the upper-body chains; the pelvis stays with the legs). */
export const SIGNATURE_BONES = [
  'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r',
] as const;

/** A clip's first and last motion per bone: rotation vectors (radians) of q(a)⁻¹ · q(b) in the bone's local frame. */
export interface ClipSignature {
  start: ReadonlyArray<readonly [string, Vec3]>;
  end: ReadonlyArray<readonly [string, Vec3]>;
}

/** Seconds of clip the signature looks at, at either end (at most a third of the clip). */
export const signatureWindow = (duration: number): number => Math.min(0.5, Math.max(0.05, duration / 3));

export interface MoveEvent {
  blockId: string;
  clipId: string;
  /** When the clip starts moving (its first frame), and when it reaches its last (null = cut before it lands). */
  start: number;
  end: number | null;
  weight: number;
}

/** Clip facts the events need. */
export type MoveClip = (clipId: string) => { oneshot: boolean; duration: number } | null;

const BIG_LAYERS: readonly TimelineLayer[] = ['base', 'upper'];

/** The big moves among a character's blocks: one-shot clips on Base and Upper at a weight of 0.4 or more. */
export function moveEvents(layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined, clip: MoveClip): MoveEvent[] {
  const out: MoveEvent[] = [];
  for (const layer of BIG_LAYERS) {
    for (const b of layers?.[layer] ?? []) {
      if (b.loop || b.weight < 0.4 || b.speed <= 0 || b.id.startsWith('fall:') || b.id.startsWith('talk:')) continue;
      const info = clip(b.clipId);
      if (!info?.oneshot) continue;
      const start = b.start + Math.max(0, -b.offset) / b.speed;
      const land = b.start + (info.duration - b.offset) / b.speed;
      out.push({ blockId: b.id, clipId: b.clipId, start, end: land <= b.start + b.length + 1e-4 ? land : null, weight: Math.min(1, b.weight) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Tuning (scaled by the Anticipation amount and the posture). */
export const WINDUP = 0.2;
export const RELEASE = 0.15;
export const COUNTER = 0.35;
export const OVERSHOOT = 0.5;
export const SETTLE_PERIOD = 0.5;
export const SETTLE_DECAY = 0.2;
export const SETTLE_LENGTH = 0.9;
/** Caps per bone (radians). */
export const COUNTER_CAP = (10 * Math.PI) / 180;
export const OVERSHOOT_CAP = (6 * Math.PI) / 180;
/**
 * Follow-up #44: a lying body rests its shoulders and arms on the surface, so they get neither the counter-move nor the
 * overshoot (they swung through the floor before every reaction); the trunk, neck and head get a fifth of it.
 */
export const RESTING_ARM_BONES: ReadonlySet<string> = new Set(['clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r']);
export const LYING_GAIN = 0.2;

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

/**
 * The counter-move weight (≤ 0: against the first motion) at `t` for a move starting at `start`: it winds up over
 * the wind-up time (×`windup`), holds, and releases over 0.15 s once the move starts.
 */
export function counterWeight(start: number, t: number, windup = 1): number {
  const a = WINDUP * windup;
  if (t < start - a || t > start + RELEASE) return 0;
  if (t <= start) return -COUNTER * smooth((t - (start - a)) / (0.75 * a));
  return -COUNTER * (1 - smooth((t - start) / RELEASE));
}

/** The overshoot weight at `t` after a move lands at `end`: past its last motion, back a little, settled. */
export function overshootWeight(end: number | null, t: number): number {
  if (end === null || t < end || t > end + SETTLE_LENGTH) return 0;
  const tau = t - end;
  return OVERSHOOT * Math.sin((Math.PI * tau) / SETTLE_PERIOD) * Math.exp(-tau / SETTLE_DECAY);
}

/** The window an event affects (for skipping work outside it). */
export const eventWindow = (e: MoveEvent, windup = 1): [number, number] =>
  [e.start - WINDUP * windup, (e.end ?? e.start + RELEASE) + SETTLE_LENGTH];

/** Scales a rotation vector by `w`, capping its angle. */
export function scaledVector(v: Readonly<Vec3>, w: number, cap: number): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) * Math.abs(w);
  const k = len > cap && len > 0 ? (cap / len) * w : w;
  return [v[0] * k, v[1] * k, v[2] * k];
}

// QR6 (SPEC §43.6): the body of a fart performance over time, a pure function of the block's data and the time into
// it. Phases (seconds, at the block's own length): anticipation (zero → brace: inhale, brace), action over the fart's
// duration (brace → action by the emission's intensity: a burst or a steady release holds the action, a build-up
// grows into it, a fade-out shrinks, a sputter pulses with each puff), release (→ the release pose), aftermath (→ the
// aftermath pose, held until the block fades out). Overlays: eye darts (Sneaky, Blame, whistling), a strain tremble,
// the surprised jolt, kicking feet lying on the front, Blame's look around, the whistle's head sway, the fan's sway.
// Everything scales with the performance amount (`scale`): linearly up to 1, softly beyond (jointGain), so a big cloud
// or an amount of 2 exaggerates without passing the joints' range; summed offsets are limited per joint
// (limitOffsets). No three.js.
import { addPose, aftermathPose, type Deg3, emptyPose, lerpPose, type PerfPose, type Side, stylePoses } from './poses.ts';
import type { Aftermath, FartStyle, PoseFamily } from './styles.ts';

/** What a body block stores (`ClipBlock.fartPerf.body`): everything the runtime needs, relative to the block. */
export interface PerfBody {
  style: FartStyle;
  family: PoseFamily;
  side: Side;
  /** Proud standing: the leg kicks back instead of out to the side. */
  legBack?: boolean;
  /** Angle scale (the amount × the fart's vigor), 0–2. */
  scale: number;
  /** Seconds: anticipation, action, release, aftermath, fade-out. */
  phases: [number, number, number, number, number];
  curve: 'burst' | 'steady' | 'buildUp' | 'fadeOut' | 'sputter';
  /** Sputter puffs in the action: [center s from the action start, half width s, strength 0.5–1.5]. */
  pulses?: Array<[number, number, number]>;
  after?: Aftermath;
  /** Blame and waft: the character to turn to. */
  target?: string;
  seed: number;
}

export interface BodyFrame extends PerfPose {
  /** Eye offsets (degrees: yaw + = left, pitch + = down). */
  eyes: [number, number];
}

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const smooth = (x: number): number => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
/** A smooth step from 0 to 1 between a and b. */
const step = (a: number, b: number, x: number): number => (b <= a ? (x >= a ? 1 : 0) : smooth((x - a) / (b - a)));

export const performanceLength = (body: Pick<PerfBody, 'phases'>): number => body.phases.reduce((s, p) => s + p, 0);

/** Seconds the after pose takes to settle in after the release. */
const SETTLE = 0.45;

/** Sum of the sputter bumps at x (seconds from the action start; raised cosines). */
export function pulseAt(pulses: readonly (readonly [number, number, number])[] | undefined, x: number): number {
  let sum = 0;
  for (const [c, half, s] of pulses ?? []) {
    const d = Math.abs(x - c);
    if (d < half) sum += s * 0.5 * (1 + Math.cos((Math.PI * d) / half));
  }
  return sum;
}

/** Intensity of the action at x seconds into it (0.4–1): the emission's curve. */
export function intensityAt(body: Pick<PerfBody, 'curve' | 'pulses' | 'phases'>, x: number): number {
  const d = Math.max(1e-3, body.phases[1]);
  const u = clamp01(x / d);
  switch (body.curve) {
    case 'buildUp': return 0.45 + 0.55 * u;
    case 'fadeOut': return 1 - 0.55 * u;
    case 'sputter': return 0.4 + 0.6 * clamp01(pulseAt(body.pulses, x));
    default: return 1;
  }
}

function addBone(p: PerfPose, bone: string, d: Deg3): void {
  const cur = p.bones[bone] ?? [0, 0, 0];
  p.bones[bone] = [cur[0] + d[0], cur[1] + d[1], cur[2] + d[2]];
}

/** Eye darts: a held fixation per slot (left, right, smaller, center), 40 ms jumps. */
function darts(x: number, slot: number, seq: readonly number[]): number {
  if (x < 0) return 0;
  const i = Math.floor(x / slot);
  const cur = seq[Math.min(i, seq.length - 1)] ?? 0;
  const prev = i > 0 ? seq[Math.min(i - 1, seq.length - 1)] ?? 0 : 0;
  return prev + (cur - prev) * step(0, 0.04, x - i * slot);
}

const DART_SEQ = [16, -16, 11, -12, 6, 0] as const;

/** The body at `local` seconds into the block (before the block weight). */
export function bodyFrameAt(body: PerfBody, local: number): BodyFrame {
  const [a, d, r, m] = body.phases;
  const P = stylePoses(body.style, body.family, body.side, body.legBack);
  const after = addPose(addPose(emptyPose(), P.release, 0.35), aftermathPose(body.after ?? null, body.family, body.side));
  const actionAt = (x: number): PerfPose => lerpPose(P.brace, P.action, intensityAt(body, x));
  const x = local - a;
  const xr = x - d;
  const xm = xr - r;
  let pose: PerfPose;
  if (local <= 0) pose = emptyPose();
  else if (x < 0) pose = lerpPose(emptyPose(), P.brace, a > 0 ? smooth(local / a) : 1);
  else if (xr < 0) {
    const attack = Math.min(0.14, d * 0.5);
    const act = actionAt(x);
    pose = x < attack ? lerpPose(P.brace, act, smooth(x / attack)) : act;
  } else if (xm < 0) pose = lerpPose(actionAt(d), P.release, r > 0 ? smooth(xr / r) : 1);
  else pose = lerpPose(P.release, after, smooth(xm / SETTLE));
  const eyes: [number, number] = [0, 0];
  const lying = body.family === 'lie_back' || body.family === 'lie_front' || body.family === 'lie_side';
  const live = x >= 0 && xr < r ? intensityAt(body, Math.min(x, d)) * (1 - step(0, r, xr)) : 0;
  switch (body.style) {
    case 'sneaky':
      // Frozen body, the eyes dart left and right while it comes out.
      eyes[0] += darts(x, 0.32, DART_SEQ) * (1 - step(d + r, d + r + 0.3, x));
      break;
    case 'strained':
      if (live > 0) {
        addBone(pose, 'spine_03', [0.8 * live * Math.sin(2 * Math.PI * 9 * local), 0, 0]);
        addBone(pose, 'clavicle_l', [0, 0, 0.9 * live * Math.sin(2 * Math.PI * 11 * local + 1)]);
        addBone(pose, 'clavicle_r', [0, 0, -0.9 * live * Math.sin(2 * Math.PI * 11 * local + 2)]);
        addBone(pose, 'head', [0.6 * live * Math.sin(2 * Math.PI * 8 * local + 2), 0.5 * live * Math.sin(2 * Math.PI * 7 * local), 0]);
      }
      break;
    case 'squeaker':
      if (live > 0) addBone(pose, 'head', [0, 0, 1.2 * live * Math.sin(2 * Math.PI * 6 * local)]);
      break;
    case 'surprised':
      if (x >= 0 && x < 0.4) {
        // The jolt: up and back fast, a small dip as it settles (lying: the chest and head only, the body stays down;
        // lying families plant no feet, so a hop lifted the whole body 2 cm off the floor).
        const j = x < 0.2 ? Math.sin((Math.PI * x) / 0.2) : -0.3 * Math.sin((Math.PI * (x - 0.2)) / 0.2);
        pose.pelvis[1] = (pose.pelvis[1] ?? 0) + (body.family === 'sit' ? 0.03 : lying ? 0 : 0.022) * j;
        addBone(pose, 'spine_02', [-5 * j, 0, 0]);
        addBone(pose, 'clavicle_l', [0, 0, 9 * j]);
        addBone(pose, 'clavicle_r', [0, 0, -9 * j]);
        addBone(pose, 'head', [-6 * j, 0, 0]);
      }
      break;
    case 'blame': {
      // Looks around first (head and eyes), then turns to the culprit.
      const look = x < 0.2 ? 1 - step(0, 0.2, x) : 0;
      if (local > 0 && look > 0) {
        const yaw = 22 * Math.sin((2 * Math.PI * local) / Math.max(0.3, a + 0.1));
        addBone(pose, 'head', [0, yaw * look * 0.6, 0]);
        addBone(pose, 'neck_01', [0, yaw * look * 0.4, 0]);
        eyes[0] += yaw * 0.5 * look;
      }
      break;
    }
    default:
      break;
  }
  // Lying on the front, the feet kick while it comes out.
  if (body.family === 'lie_front' && (body.style === 'proud' || body.style === 'strained' || body.style === 'surprised') && live > 0) {
    const k = 25 * live * Math.sin(2 * Math.PI * 2.4 * local);
    addBone(pose, 'calf_l', [k, 0, 0]);
    addBone(pose, 'calf_r', [-k, 0, 0]);
  }
  if (xm >= 0 && body.after) {
    const beat = step(0, SETTLE, xm) * (1 - step(m - 0.2, m + 0.3, xm));
    if (body.after === 'whistle') {
      addBone(pose, 'head', [0, 7 * beat * Math.sin(2 * Math.PI * 0.55 * xm), 0]);
      eyes[0] += 10 * beat * Math.sin(2 * Math.PI * 0.55 * xm + 0.8);
      eyes[1] -= 9 * beat;
    } else if (body.after === 'fan') {
      addBone(pose, 'spine_03', [0, 2 * beat * Math.sin(2 * Math.PI * 3 * xm), 0]);
    }
  }
  return scaleFrame({ ...pose, eyes }, body.scale);
}

/** Beyond scale 1, this share of the extra scale reaches the joints (scale 1.6 → ×1.27, 2 → ×1.45). */
const SOFT_GAIN = 0.45;

/**
 * The gain of the body's angles and moves for a performance scale (0–2): linear up to 1, then soft, so the poses
 * (sized for scale 1: a 30° leg lift, a 52° look back, a knee raised to 88°) stay inside the joints' range when a big
 * cloud (1.6) or the amount (up to 2) exaggerates them.
 */
export function jointGain(scale: number): number {
  const s = Math.min(2, Math.max(0, scale));
  return s <= 1 ? s : 1 + SOFT_GAIN * (s - 1);
}

/** Angles and moves × the joint gain (the planted/free feet and the turn share are not scaled; tiptoe at most 1.3×). */
function scaleFrame(f: BodyFrame, scale: number): BodyFrame {
  const k = jointGain(scale);
  const bones: Record<string, Deg3> = {};
  for (const [name, d] of Object.entries(f.bones)) bones[name] = [d[0] * k, d[1] * k, d[2] * k];
  return {
    bones, pelvis: [f.pelvis[0] * k, f.pelvis[1] * k, f.pelvis[2] * k], free: f.free, tiptoe: f.tiptoe * Math.min(1.3, k),
    turn: clamp01(f.turn) * Math.min(1, k), eyes: f.eyes,
  };
}

/**
 * Limits of summed offsets (degrees about one carried axis: 0 = X, 1 = Y), for overlapping blocks and the largest
 * gains: the bones of a group are scaled down together past `max` (|sum|), or one bone is clamped (`min`/`max`).
 */
const OFFSET_LIMITS: ReadonlyArray<{ bones: readonly string[]; axis: 0 | 1; max: number; min?: number; signed?: boolean }> = [
  { bones: ['neck_01', 'head'], axis: 1, max: 60 }, // looking over the shoulder: the neck turns ~60° over the chest
  { bones: ['spine_01', 'spine_02', 'spine_03'], axis: 1, max: 40 }, // trunk twist
  { bones: ['neck_01', 'head'], axis: 0, max: 40 }, // nod down / chin up
  { bones: ['calf_l'], axis: 0, max: 120, min: -5, signed: true }, // knee bend (never backward)
  { bones: ['calf_r'], axis: 0, max: 120, min: -5, signed: true },
  { bones: ['thigh_l'], axis: 0, max: 40, min: -100, signed: true }, // hip flexion (−) / extension (+)
  { bones: ['thigh_r'], axis: 0, max: 40, min: -100, signed: true },
];

/** Limits a summed performance's bone offsets in place (OFFSET_LIMITS). */
export function limitOffsets(bones: Map<string, Deg3>): void {
  for (const lim of OFFSET_LIMITS) {
    if (lim.signed) {
      const d = bones.get(lim.bones[0]!);
      if (d) d[lim.axis] = Math.min(lim.max, Math.max(lim.min ?? -lim.max, d[lim.axis]));
      continue;
    }
    let sum = 0;
    for (const name of lim.bones) sum += bones.get(name)?.[lim.axis] ?? 0;
    if (Math.abs(sum) <= lim.max) continue;
    const k = lim.max / Math.abs(sum);
    for (const name of lim.bones) {
      const d = bones.get(name);
      if (d) d[lim.axis] *= k;
    }
  }
}

/** Spreads a yaw (degrees, + = left) over the spine, neck and head (turning toward the target). */
export function turnBones(yaw: number): Array<[string, Deg3]> {
  const y = Math.max(-100, Math.min(100, yaw));
  return [['spine_01', [0, 0.12 * y, 0]], ['spine_02', [0, 0.18 * y, 0]], ['spine_03', [0, 0.2 * y, 0]], ['neck_01', [0, 0.2 * y, 0]], ['head', [0, 0.3 * y, 0]]];
}

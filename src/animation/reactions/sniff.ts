// QR7 (SPEC §43.7): the procedural body of smell reactions, additive offsets over any base pose (the QR6 FartRig poses
// them: degrees around the rest-global axes, X = the character's left so +X flexes forward, +Y turns left, +Z raises
// the left side; a pelvis move in character space; planted feet kept by its IK). Kinds:
//   notice  — a turn toward the source with two quick sniffs, then back;
//   wrinkle — the head pulls back and away;
//   sniff   — the sniff check (investigate): lean in toward the source, a chest inhale with three short sniffs, then a
//             recoil (head and chest snap back, a turn away, shoulders up), held a moment and eased off;
//   hold    — holding the breath: chest up, shoulders up, then a gasp out at the end;
//   gag     — two retches (the torso folds forward, the shoulders hunch);
//   daze    — a slow dazed sway (head and torso roll, a droop);
//   swoon   — standing faint: a sway, then the knees buckle (the pelvis sinks, the feet stay) and the head drops.
// Families (from the attachment or the base clip, like QR6): upright ones move the spine; lying ones only the neck and
// head (the body keeps its base pose: posture-safe). Pure: a function of the body data and the time into it.
// Follow-up #44: inside a box (family 'box': crouched in it, or sitting in it with the head out through the lid) the
// trunk cannot lean or fold either: only the neck, head and shoulders move, as lying.
import type { BodyFrame } from '../fartPerformance/body.ts';
import { addPose, type Deg3, emptyPose, type PerfPose } from '../fartPerformance/poses.ts';
import type { PoseFamily } from '../fartPerformance/styles.ts';

export const SMELL_BODY_KINDS = ['notice', 'wrinkle', 'sniff', 'hold', 'gag', 'daze', 'swoon'] as const;
export type SmellBodyKind = (typeof SMELL_BODY_KINDS)[number];

/** What a smell body block stores (`ClipBlock.smell.body`). */
export interface SmellBody {
  kind: SmellBodyKind;
  family: PoseFamily;
  /** 0–1.5: how big the moves are. */
  scale: number;
  /** Seconds the body plays (the block may be stretched: time scales to it). */
  length: number;
  /** The character the smell comes from (the turn aims at its root). */
  target?: string;
  seed: number;
}

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const smooth = (x: number): number => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
/** 0 → 1 between a and b, held, then 1 → 0 between c and d. */
const plateau = (x: number, a: number, b: number, c: number, d: number): number =>
  Math.min(b > a ? smooth((x - a) / (b - a)) : x >= a ? 1 : 0, d > c ? 1 - smooth((x - c) / (d - c)) : x < c ? 1 : 0);
/** A raised-cosine bump of half width h centred at c. */
const bump = (x: number, c: number, h: number): number => (Math.abs(x - c) < h ? 0.5 * (1 + Math.cos((Math.PI * (x - c)) / h)) : 0);

const upright = (f: PoseFamily): boolean => f === 'stand' || f === 'sit' || f === 'kneel';
const both = (bone: string, left: Deg3): Record<string, Deg3> => ({ [`${bone}_l`]: left, [`${bone}_r`]: [left[0], -left[1], -left[2]] });

function pose(bones: Record<string, Deg3>, o: Partial<Omit<PerfPose, 'bones'>> = {}): PerfPose {
  return { ...emptyPose(), bones, ...o, free: o.free ?? { l: 0, r: 0 } };
}

/** Leaning toward something ahead (upright: the spine; lying: the head lifts toward it). */
function leanIn(f: PoseFamily): PerfPose {
  if (upright(f)) {
    return pose({ spine_01: [4, 0, 0], spine_02: [7, 0, 0], spine_03: [6, 0, 0], neck_01: [8, 0, 0], head: [5, 0, 0] },
      { pelvis: [0, 0, f === 'stand' ? -0.03 : 0] });
  }
  if (f === 'lie_front') return pose({ neck_01: [-12, 0, 0], head: [-8, 0, 0] });
  return pose({ neck_01: [14, 0, 0], head: [8, 0, 0] });
}

/** The chest fills (inhale), the head tips up a little, the shoulders rise. */
function inhale(f: PoseFamily): PerfPose {
  if (!upright(f)) return pose({ head: [-4, 0, 0], ...both('clavicle', [0, 0, 3]) });
  return pose({ spine_02: [-3, 0, 0], spine_03: [-4.5, 0, 0], ...both('clavicle', [0, 0, 5]), head: [-4, 0, 0] });
}

/** Snapping back from the smell (head and chest back, shoulders up). */
function recoil(f: PoseFamily): PerfPose {
  if (!upright(f)) {
    if (f === 'lie_front') return pose({ neck_01: [6, 0, 0], head: [10, 0, 0], ...both('clavicle', [0, 0, 6]) });
    return pose({ neck_01: [-8, 0, 0], head: [-12, 0, 0], ...both('clavicle', [0, 0, 6]) });
  }
  return pose({
    spine_01: [-3, 0, 0], spine_02: [-6, 0, 0], spine_03: [-6, 0, 0], neck_01: [-8, 0, 0], head: [-12, 0, 0], ...both('clavicle', [0, 0, 9]),
  }, { pelvis: [0, 0, f === 'stand' ? 0.02 : 0] });
}

/** A retch: the torso folds forward, shoulders hunch, head drops. */
function retch(f: PoseFamily): PerfPose {
  if (!upright(f)) return pose({ neck_01: [f === 'lie_front' ? -6 : 10, 0, 0], head: [8, 0, 0], ...both('clavicle', [0, 0, 5]) });
  return pose({ spine_01: [5, 0, 0], spine_02: [10, 0, 0], spine_03: [8, 0, 0], neck_01: [6, 0, 0], head: [10, 0, 0], ...both('clavicle', [0, 0, 7]) },
    { pelvis: [0, 0, f === 'stand' ? -0.03 : 0] });
}

/** Body frame of a smell reaction `x` seconds into it (at the body's own length). */
export function smellFrameAt(body: SmellBody, x: number): BodyFrame {
  const out: BodyFrame = { ...emptyPose(), eyes: [0, 0] };
  const L = Math.max(0.2, body.length);
  const k = Math.max(0, Math.min(1.5, body.scale));
  const f = body.family;
  const fadeOut = 1 - smooth((x - (L - 0.45)) / 0.45);
  switch (body.kind) {
    case 'notice': {
      const on = plateau(x, 0, 0.4, L - 0.6, L);
      out.turn = 0.35 * on;
      const sniffs = bump(x, 0.55, 0.12) + bump(x, 0.85, 0.12);
      addPose(out, inhale(f), 0.6 * sniffs * k);
      addPose(out, leanIn(f), 0.25 * on * k);
      break;
    }
    case 'wrinkle': {
      const on = plateau(x, 0, 0.3, L - 0.6, L);
      addPose(out, recoil(f), 0.45 * on * k);
      out.turn = -0.15 * on;
      break;
    }
    case 'sniff': {
      // Lean in (0–0.7 s), inhale with three sniffs (0.7–1.4 s), recoil (1.4–1.65 s), hold, ease off.
      const lean = smooth(x / 0.7) * (1 - smooth((x - 1.4) / 0.2));
      const breath = plateau(x, 0.7, 1.0, 1.35, 1.5);
      const sniffs = bump(x, 0.85, 0.08) + bump(x, 1.05, 0.08) + bump(x, 1.25, 0.08);
      const back = plateau(x, 1.4, 1.65, Math.max(1.7, L - 0.9), L);
      addPose(out, leanIn(f), lean * k);
      addPose(out, inhale(f), (0.6 * breath + 0.5 * sniffs) * k);
      addPose(out, recoil(f), back * k);
      out.turn = 0.45 * lean - 0.3 * back;
      break;
    }
    case 'hold': {
      const held = plateau(x, 0, 0.35, L - 0.7, L - 0.45);
      const gasp = bump(x, L - 0.35, 0.3);
      addPose(out, inhale(f), 1.1 * held * k);
      addPose(out, retch(f), 0.45 * gasp * k);
      break;
    }
    case 'gag': {
      const r = bump(x, 0.35, 0.25) + 0.8 * bump(x, 0.95, 0.25);
      addPose(out, retch(f), r * k);
      addPose(out, recoil(f), 0.25 * plateau(x, 1.1, 1.4, L - 0.5, L) * k);
      break;
    }
    case 'daze': {
      const on = plateau(x, 0, 0.5, L - 0.8, L);
      const w = 2 * Math.PI * 0.55 * x;
      const roll = Math.sin(w) * 5 * on * k;
      const nod = (0.5 + 0.5 * Math.sin(w * 0.5 + 1)) * 6 * on * k;
      const spine: Record<string, Deg3> = upright(f) ? { spine_02: [0, 0, roll * 0.5], spine_03: [0, 0, roll * 0.6] } : {};
      addPose(out, pose({ ...spine, neck_01: [nod * 0.4, 0, roll * 0.6], head: [nod, Math.sin(w * 0.7) * 4 * on * k, roll] }));
      out.eyes = [Math.sin(w * 1.3) * 6 * on, -3 * on];
      break;
    }
    case 'swoon': {
      // Sway for 1.2 s, then the knees give (0.6 s) and stay bent; the head drops. Only standing families sink.
      const sway = plateau(x, 0, 0.3, 1.2, 1.6);
      const w = 2 * Math.PI * 0.8 * x;
      addPose(out, pose({ spine_03: [0, 0, Math.sin(w) * 4 * sway], head: [4 * sway, 0, Math.sin(w) * 6 * sway] }));
      const sink = smooth((x - 1.2) / 0.6) * fadeOut;
      const deep = f === 'stand' ? 1 : 0;
      addPose(out, pose({ spine_02: [10, 0, 0], spine_03: [8, 0, 0], neck_01: [10, 0, 0], head: [16, 0, 0], ...both('clavicle', [0, 0, -5]) },
        { pelvis: [0, -0.34 * deep, -0.06 * deep] }), sink * Math.min(1, k + 0.2));
      out.eyes = [0, 8 * sink];
      break;
    }
  }
  if (body.kind !== 'swoon') {
    // Every kind eases off over its last 0.45 s (the block's blend out does the rest).
    for (const d of Object.values(out.bones)) for (let i = 0; i < 3; i++) d[i] = (d[i] ?? 0) * fadeOut;
    for (let i = 0; i < 3; i++) out.pelvis[i] = (out.pelvis[i] ?? 0) * fadeOut;
    out.turn *= fadeOut;
  }
  return out;
}

/** Feet stay where the base pose put them in upright families (the swoon's sink bends the knees). */
export const smellPlantsFeet = (body: Pick<SmellBody, 'family'>): boolean => upright(body.family);

/** Default length (s) of each kind at scale 1 (hold and daze stretch with the exposure). */
export const SMELL_BODY_LENGTH: Readonly<Record<SmellBodyKind, number>> = {
  notice: 1.8, wrinkle: 2.2, sniff: 2.9, hold: 3, gag: 2, daze: 3, swoon: 4,
};

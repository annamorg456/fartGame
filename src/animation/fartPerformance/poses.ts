// QR6 (SPEC §43.6): the body poses of a fart performance: additive offsets (degrees around the character's rest-global
// axes, carried by the parent: X = the character's left, so +X flexes forward / bends a knee / tips the toes down;
// Y = up, +Y turns to the left; Z = forward, +Z raises the left side), a pelvis move in character space (metres) and
// which feet stay planted. Primitives (leg lift, hips back, crouch, cheek lift, knee up, …) are composed per style and
// pose family into the brace (anticipation), action, release and aftermath poses. Pure data and math.
import type { Aftermath, FartStyle, PoseFamily } from './styles.ts';

export type Deg3 = [number, number, number];
export type Side = 'l' | 'r';

export interface PerfPose {
  bones: Record<string, Deg3>;
  /** Pelvis move in character space (m): x = left, y = up, z = forward. */
  pelvis: Deg3;
  /** 1 = the foot is free (lifted, kicking); 0 = planted where the base pose put it. */
  free: { l: number; r: number };
  /** Heel lift of the planted feet (m, on tiptoe). */
  tiptoe: number;
  /** Share of the turn toward the target (Blame, waft; the runtime knows where the target is). */
  turn: number;
}

export const emptyPose = (): PerfPose => ({ bones: {}, pelvis: [0, 0, 0], free: { l: 0, r: 0 }, tiptoe: 0, turn: 0 });

const other = (s: Side): Side => (s === 'l' ? 'r' : 'l');
/** +1 for the left side, −1 for the right (Y and Z mirror). */
const sign = (s: Side): number => (s === 'l' ? 1 : -1);

/** Adds `k` × `b` into `a` (in place) and returns `a`. */
export function addPose(a: PerfPose, b: PerfPose, k = 1): PerfPose {
  for (const [name, d] of Object.entries(b.bones)) {
    const cur = a.bones[name] ?? [0, 0, 0];
    a.bones[name] = [cur[0] + d[0] * k, cur[1] + d[1] * k, cur[2] + d[2] * k];
  }
  for (let i = 0; i < 3; i++) a.pelvis[i] = (a.pelvis[i] ?? 0) + (b.pelvis[i] ?? 0) * k;
  a.free.l = Math.max(a.free.l, b.free.l * Math.min(1, Math.abs(k)));
  a.free.r = Math.max(a.free.r, b.free.r * Math.min(1, Math.abs(k)));
  a.tiptoe += b.tiptoe * k;
  a.turn += b.turn * k;
  return a;
}

/** a + (b − a)·u (a new pose). */
export function lerpPose(a: PerfPose, b: PerfPose, u: number): PerfPose {
  const out = addPose(emptyPose(), a, 1 - u);
  addPose(out, b, u);
  out.free = { l: a.free.l + (b.free.l - a.free.l) * u, r: a.free.r + (b.free.r - a.free.r) * u };
  return out;
}

/** Builds a pose from parts (each scaled by its k). */
function compose(...parts: Array<[PerfPose, number]>): PerfPose {
  const out = emptyPose();
  for (const [p, k] of parts) if (k !== 0) addPose(out, p, k);
  return out;
}

function pose(bones: Record<string, Deg3>, o: Partial<Omit<PerfPose, 'bones'>> = {}): PerfPose {
  return { ...emptyPose(), bones, ...o, free: o.free ?? { l: 0, r: 0 } };
}

const both = (bone: string, left: Deg3): Record<string, Deg3> => ({ [`${bone}_l`]: left, [`${bone}_r`]: [left[0], -left[1], -left[2]] });

// ---- Primitives (k = 1 is the full move) ----

/** Standing: a leg lifts out to the side; the pelvis shifts over the standing foot and tilts up on the lifted side. */
export function legLiftSide(s: Side): PerfPose {
  const g = sign(s);
  return pose({
    [`thigh_${s}`]: [-10, 0, 30 * g], [`calf_${s}`]: [24, 0, 0], [`foot_${s}`]: [10, 0, 0],
    pelvis: [0, 0, 6 * g], [`thigh_${other(s)}`]: [0, 0, -5 * g],
    spine_01: [0, 0, -4 * g], spine_02: [0, 0, -3 * g], spine_03: [0, 0, -1 * g], head: [0, 0, -2 * g],
  }, { pelvis: [-0.04 * g, 0.012, 0], free: s === 'l' ? { l: 1, r: 0 } : { l: 0, r: 1 } });
}

/** Standing: a leg kicks back, the knee bent; the body leans forward a little for balance. */
export function legLiftBack(s: Side): PerfPose {
  const g = sign(s);
  return pose({
    [`thigh_${s}`]: [24, 0, 4 * g], [`calf_${s}`]: [58, 0, 0], [`foot_${s}`]: [16, 0, 0],
    spine_01: [5, 0, 0], spine_02: [2, 0, 0], head: [-5, 0, 0],
  }, { pelvis: [-0.025 * g, 0.005, 0.015], free: s === 'l' ? { l: 1, r: 0 } : { l: 0, r: 1 } });
}

/** Standing or kneeling: the hips push back (pelvis tipped forward, legs kept), the chest a little forward. */
export const hipsBack = (): PerfPose => pose({ pelvis: [11, 0, 0], ...both('thigh', [-11, 0, 0]), spine_01: [-4, 0, 0], head: [-3, 0, 0] },
  { pelvis: [0, -0.02, -0.05] });

/** The crouch's upper body alone (chest forward, eyes ahead): a hunch with the pelvis kept. */
const HUNCH: Record<string, Deg3> = { spine_01: [6, 0, 0], spine_02: [5, 0, 0], neck_01: [-3, 0, 0], head: [-6, 0, 0] };

/** Standing: a slight crouch (the knees bend through the planted-feet IK), chest forward, eyes ahead. */
export const crouch = (): PerfPose => pose({ ...HUNCH }, { pelvis: [0, -0.075, -0.025] });

/**
 * Kneeling: hunches forward with the pelvis kept (a kneeling body is already low: a crouch's dropped pelvis folded the
 * raised leg's hip 15-25° past its kneeling flexion through the planted-feet IK).
 */
export const hunch = (): PerfPose => pose({ ...HUNCH });

/** Up on the toes, standing tall, shoulders up. */
export const tiptoe = (): PerfPose => pose({
  spine_02: [-3, 0, 0], spine_03: [-3, 0, 0], ...both('clavicle', [0, 0, 6]), head: [-4, 0, 0],
}, { pelvis: [0, 0.045, 0], tiptoe: 0.045 });

/** The brace: chest up, shoulders up a little (a breath in). */
export const inhale = (): PerfPose => pose({ spine_02: [-2.5, 0, 0], spine_03: [-3.5, 0, 0], ...both('clavicle', [0, 0, 4]), head: [-2, 0, 0] });

/** The breath out: shoulders drop, the upper back rounds, the head sinks. */
export const exhale = (): PerfPose => pose({
  spine_02: [3, 0, 0], spine_03: [4, 0, 0], neck_01: [2, 0, 0], head: [5, 0, 0], ...both('clavicle', [0, 0, -6]), ...both('upperarm', [0, 0, -2]),
}, { pelvis: [0, -0.006, 0] });

/** Chest up, chin up: pleased with oneself. */
export const smugChest = (s: Side): PerfPose => pose({
  spine_02: [-3, 0, 0], spine_03: [-5, 0, 0], neck_01: [-2, 0, 0], head: [-6, 0, 3 * sign(s)], ...both('clavicle', [0, 4, 0]),
});

/** A tiny lean to one side. */
export const lean = (s: Side): PerfPose => {
  const g = sign(s);
  return pose({ spine_01: [0, 0, 2 * g], spine_02: [0, 0, 2 * g], spine_03: [0, 0, 1.5 * g], head: [0, 0, -2 * g] }, { pelvis: [0.01 * g, 0, 0] });
};

/**
 * Looks back over the shoulder at the backside (turned toward side `s`, head down). The neck takes 40° over the chest
 * at scale 1 (58° at the largest gain), inside its ~60-70° range; the trunk turns 24°.
 */
export const lookBack = (s: Side): PerfPose => {
  const g = sign(s);
  return pose({ spine_02: [0, 10 * g, 0], spine_03: [0, 14 * g, 0], neck_01: [6, 16 * g, 0], head: [12, 24 * g, 0] });
};

/** Seated: one cheek lifts off the seat (pelvis rolled up on that side, shifted over the other); the torso leans away. */
export function cheekLift(s: Side): PerfPose {
  const g = sign(s);
  return pose({
    pelvis: [0, 0, 13 * g], spine_01: [0, 0, -4 * g], spine_02: [0, 0, -3 * g], spine_03: [0, 0, -1 * g], head: [0, 0, -3 * g],
    [`thigh_${s}`]: [-3, 0, -4 * g],
  }, { pelvis: [-0.03 * g, 0.015, 0] });
}

/**
 * Seated: the leg on the lifted cheek's side comes up off the floor, knee up and out, the shin hanging (the game's fart in
 * her seat; the user, 2026-11-30: "she lifts a leg while seated").
 */
export function seatLegLift(s: Side): PerfPose {
  const g = sign(s);
  return pose({ [`thigh_${s}`]: [-20, 0, 12 * g], [`calf_${s}`]: [12, 0, 0], [`foot_${s}`]: [10, 0, 0] }, { free: s === 'l' ? { l: 1, r: 0 } : { l: 0, r: 1 } });
}

/** Seated: rocks forward (pelvis and back tip toward the knees). */
export const rockForward = (): PerfPose => pose({
  pelvis: [4, 0, 0], ...both('thigh', [-4, 0, 0]), spine_01: [7, 0, 0], spine_02: [6, 0, 0], spine_03: [3, 0, 0], head: [-8, 0, 0],
}, { pelvis: [0, 0, 0.02] });

/** Seated: sinks into the seat (slides forward a little, back rounds). */
export const sink = (): PerfPose => pose({ spine_02: [4, 0, 0], spine_03: [5, 0, 0], head: [3, 0, 0] }, { pelvis: [0, -0.01, 0.015] });

/** Seated or kneeling: rises a little (sits up tall). */
export const rise = (): PerfPose => pose({ spine_02: [-4, 0, 0], spine_03: [-3, 0, 0], ...both('clavicle', [0, 0, 6]), head: [-3, 0, 0] },
  { pelvis: [0, 0.022, 0] });

/**
 * Lying on the back: a knee comes up. The knee bends twice the hip, so with the thigh and shin about as long the foot
 * slides toward the buttock on the floor at any scale instead of lifting (55°/88° lifted it 11 cm).
 */
export const kneeUp = (s: Side): PerfPose => pose({ [`thigh_${s}`]: [-40, 0, 4 * sign(s)], [`calf_${s}`]: [80, 0, 0], [`foot_${s}`]: [-8, 0, 0] },
  { free: s === 'l' ? { l: 1, r: 0 } : { l: 0, r: 1 } });

/**
 * Lying on the back: the hips lift off the floor, the shoulders stay down; the legs tip down by asin(lift / leg) so the
 * heels stay on the floor (lying families plant no feet).
 */
export const hipLift = (): PerfPose => pose({ spine_01: [-5, 0, 0], spine_02: [-2, 0, 0], ...both('thigh', [3.4, 0, 0]) }, { pelvis: [0, 0.05, 0] });

/** Lying on the back: a small crunch (head and shoulders up). */
export const crunch = (): PerfPose => pose({ spine_02: [8, 0, 0], spine_03: [6, 0, 0], neck_01: [10, 0, 0], head: [6, 0, 0] });

/** Lying: looks down along the body at the feet. */
export const lookDown = (): PerfPose => pose({ neck_01: [14, 0, 0], head: [10, 0, 0] });

/** Lying on the front: both feet come up behind (knees bent). */
export const feetUp = (): PerfPose => pose({ ...both('calf', [42, 0, 0]), ...both('foot', [12, 0, 0]) }, { free: { l: 1, r: 1 } });

/** Lying on the front: the head and chest lift a little. */
export const frontArch = (): PerfPose => pose({ spine_03: [-5, 0, 0], neck_01: [-8, 0, 0], head: [-8, 0, 0] });

/** Lying on the side: curls up (knees toward the chest, back rounds, hips back). */
export const sideTuck = (): PerfPose => pose({ ...both('thigh', [-25, 0, 0]), ...both('calf', [35, 0, 0]), spine_02: [6, 0, 0], spine_03: [4, 0, 0] },
  { pelvis: [0, 0, -0.03], free: { l: 1, r: 1 } });

/** Kneeling: the hips shift to one side. */
export function hipShift(s: Side): PerfPose {
  const g = sign(s);
  return pose({ pelvis: [0, 0, -5 * g], spine_01: [0, 0, 3 * g], spine_02: [0, 0, 2 * g], head: [0, 0, -1 * g] }, { pelvis: [0.05 * g, 0, -0.01] });
}

/** Inside a box: shoulders scrunch up and in, head down. */
export const scrunch = (): PerfPose => pose({
  ...both('clavicle', [0, -6, 9]), spine_03: [6, 0, 0], neck_01: [6, 0, 0], head: [6, 0, 0], ...both('upperarm', [0, 0, -4]),
});

/** Turns toward the target (the runtime spreads the yaw over the spine, neck and head). */
export const turnTo = (): PerfPose => pose({}, { turn: 1 });

// ---- Style recipes ----

export interface StylePoses {
  brace: PerfPose;
  action: PerfPose;
  release: PerfPose;
}

const standing = (f: PoseFamily): boolean => f === 'stand';

/** The brace, action and release poses of a style in a pose family (side = the leg, cheek or knee that moves). */
export function stylePoses(style: FartStyle, family: PoseFamily, s: Side, legBack = false): StylePoses {
  const lying = family === 'lie_back' || family === 'lie_front' || family === 'lie_side';
  switch (style) {
    case 'sneaky': {
      const action = family === 'sit' ? compose([cheekLift(s), 0.35], [inhale(), 0.4])
        : family === 'lie_back' ? compose([kneeUp(s), 0.2], [inhale(), 0.3])
        : family === 'lie_front' ? compose([feetUp(), 0.4])
        : family === 'lie_side' ? compose([sideTuck(), 0.3])
        : family === 'kneel' ? compose([hipShift(s), 0.4], [inhale(), 0.4])
        : family === 'box' ? compose([scrunch(), 0.6])
        : compose([lean(s), 1], [inhale(), 0.6]);
      return { brace: compose([inhale(), 0.6]), action, release: compose([exhale(), 0.35], [lean(s), 0.4]) };
    }
    case 'proud': {
      const action = family === 'sit' ? compose([cheekLift(s), 1.15], [seatLegLift(s), 1], [smugChest(s), 0.8])
        : family === 'lie_back' ? compose([kneeUp(s), 1], [hipLift(), 0.6])
        : family === 'lie_front' ? compose([feetUp(), 1], [frontArch(), 0.6])
        : family === 'lie_side' ? compose([sideTuck(), 0.5], [smugChest(s), 0.4])
        : family === 'kneel' ? compose([hipShift(s), 1], [smugChest(s), 1])
        : family === 'box' ? compose([scrunch(), 0.3], [smugChest(s), 0.6], [hipShift(s), 0.4])
        : compose([legBack ? legLiftBack(s) : legLiftSide(s), 1], [smugChest(s), 1]);
      const brace = compose([inhale(), 1], [smugChest(s), 0.5]);
      const release = lying ? compose([smugChest(s), 0.4]) : compose([smugChest(s), 0.8], [standing(family) ? legLiftSide(s) : emptyPose(), 0.1]);
      return { brace, action, release };
    }
    case 'strained': {
      const action = family === 'sit' ? compose([rockForward(), 1], [cheekLift(s), 0.4])
        : family === 'lie_back' ? compose([kneeUp('l'), 0.7], [kneeUp('r'), 0.7], [crunch(), 1])
        : family === 'lie_front' ? compose([frontArch(), 0.5], [feetUp(), 0.7])
        : family === 'lie_side' ? compose([sideTuck(), 1])
        : family === 'kneel' ? compose([hunch(), 1], [scrunch(), 0.35])
        : family === 'box' ? compose([scrunch(), 1])
        : compose([crouch(), 1], [hipsBack(), 0.8]);
      const brace = family === 'stand' ? compose([inhale(), 1], [crouch(), 0.3]) : compose([inhale(), 1]);
      const release = family === 'stand' ? compose([crouch(), 0.25], [exhale(), 0.7]) : compose([exhale(), 0.8]);
      return { brace, action, release };
    }
    case 'surprised': {
      // Face down the head already lies turned to one side (~75°): it lifts instead of turning further (or into the floor).
      const look = family === 'lie_front' ? frontArch() : lookBack(s);
      const action = family === 'sit' ? compose([lookBack(s), 0.8], [cheekLift(s), 0.3])
        : family === 'lie_back' ? compose([lookDown(), 1], [kneeUp(s), 0.4])
        : family === 'lie_front' ? compose([look, 1], [feetUp(), 0.5])
        : family === 'lie_side' ? compose([lookBack(s), 0.6])
        : family === 'kneel' ? compose([lookBack(s), 1])
        : family === 'box' ? compose([scrunch(), 0.6], [lookBack(s), 0.4])
        : compose([lookBack(s), 1], [hipsBack(), 0.25]);
      return { brace: compose([inhale(), 0.4]), action, release: compose([look, lying ? 0.4 : 0.6]) };
    }
    case 'relieved': {
      const action = family === 'sit' ? compose([sink(), 1], [exhale(), 1])
        : family === 'lie_back' ? compose([exhale(), 0.8], [hipLift(), 0.3])
        : lying ? compose([exhale(), 0.8])
        : family === 'kneel' ? compose([exhale(), 1], [hunch(), 0.3])
        : family === 'box' ? compose([exhale(), 1], [scrunch(), 0.3])
        : compose([exhale(), 1], [hipsBack(), 0.2]);
      const release = family === 'sit' ? compose([sink(), 1], [exhale(), 1.1]) : compose([exhale(), 1.1]);
      return { brace: compose([inhale(), 1.2], [family === 'stand' ? crouch() : emptyPose(), 0.15]), action, release };
    }
    case 'squeaker': {
      const action = family === 'sit' ? compose([rise(), 1], [cheekLift(s), 0.4])
        : family === 'lie_back' ? compose([hipLift(), 0.6], [kneeUp('l'), 0.3], [kneeUp('r'), 0.3])
        : family === 'lie_front' ? compose([feetUp(), 1])
        : family === 'lie_side' ? compose([sideTuck(), 0.5])
        : family === 'kneel' ? compose([rise(), 1.6])
        : family === 'box' ? compose([scrunch(), 0.8], [rise(), 0.6])
        : compose([tiptoe(), 1]);
      return { brace: compose([inhale(), 0.6]), action, release: family === 'stand' ? compose([tiptoe(), 0.3]) : compose([inhale(), 0.3]) };
    }
    case 'blame': {
      const body = lying ? 0.45 : 1;
      const action = family === 'sit' || family === 'stand' || family === 'kneel'
        ? compose([turnTo(), body], [lean(s), 0.3]) : compose([turnTo(), body]);
      return { brace: compose([inhale(), 0.5]), action, release: compose([turnTo(), body * 0.8]) };
    }
  }
}

/** The body pose of the aftermath beat (none = the release pose fading). */
export function aftermathPose(after: Aftermath | null, family: PoseFamily, s: Side): PerfPose {
  const lying = family === 'lie_back' || family === 'lie_front' || family === 'lie_side';
  switch (after) {
    case 'fan': return compose([pose({ spine_03: [0, -8, 0], neck_01: [0, -8, 0], head: [5, -14, 0] }), 1], [family === 'stand' ? hipsBack() : emptyPose(), 0.2]);
    case 'waft': return compose([turnTo(), lying ? 0.4 : 0.7], [pose({ spine_02: [3, 0, 0] }), 1]);
    case 'smug': return compose([smugChest(s), 1]);
    case 'whistle': return pose({ neck_01: [-3, 0, 0], head: [-7, 0, 4 * sign(s)] });
    default: return emptyPose();
  }
}

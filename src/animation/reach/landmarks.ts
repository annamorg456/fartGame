// Body landmarks for hand contacts (follow-up #44, SPEC §48): points on the skin of a posed skeleton, built from its
// joints and the contact proxies' radii of that body (src/interaction/contacts/proxies.ts), so one name puts a hand on
// the same spot of any body. A landmark is a joint (or a point between two joints) plus an offset in the carried frame
// of a bone (character axes turned by the bone's rotation from rest: x = the body's left, y = up, z = forward), part
// fixed and part in proxy radii. Face points were measured on the rest-pose meshes of both base bodies (nose tip, mouth,
// chin, brow, crown, back of the head, ears) in head-radius units, which agree within 0.1 between the sexes; the torso
// and limb factors put the point on the mesh surface (chest and belly front, lower back, side of the hips, back of the
// glutes, front of the thigh and knee). Shared by cliplib's reach keys (asset-pipeline/node/cliplib/landmarks.ts, on
// the authoring skeleton) and the runtime reach (reach/apply.ts, on the live, morphed skeleton in world space).
// Pure three.js math, no I/O.
import { Quaternion, Vector3 } from 'three';
import type { Sex } from '../../character/body/params.ts';

type V3 = [number, number, number];
export type HandSide = 'l' | 'r';

export interface LandmarkDef {
  /** Origin: joint `a`, or the point `t` of the way from `a` to `b`. */
  a: string;
  b?: string;
  t?: number;
  /** Bone whose carried frame holds the offsets (and a reach offset). */
  frame: string;
  /** Fixed offset (m at the authored height). */
  off?: V3;
  /** Offset in units of a contact proxy's radius. */
  r?: [string, V3];
  /** Per-sex factor on `r` where the proxy's radius does not follow the flesh (the glutes). */
  sexScale?: Partial<Record<Sex, number>>;
}

const head = (v: V3): LandmarkDef => ({ a: 'head', frame: 'head', r: ['head', v] });
/** `name_l` and `name_r` (x = +1 on the left, −1 on the right). */
const both = (name: string, make: (s: HandSide, x: number) => LandmarkDef): Record<string, LandmarkDef> =>
  Object.fromEntries((['l', 'r'] as const).map((s) => [`${name}_${s}`, make(s, s === 'l' ? 1 : -1)]));

/** Every landmark a reach can name (`_l` / `_r` pairs mirror), besides the palms `hand_l` / `hand_r`. */
export const LANDMARKS: Readonly<Record<string, LandmarkDef>> = {
  nose: head([0, 0.02, 1.28]),
  mouth: head([0, -0.26, 1.2]),
  chin: head([0, -0.95, 0.43]),
  forehead: head([0, 0.62, 1.11]),
  crown: head([0, 1.59, 0.08]),
  back_of_head: head([0, 0.79, -1]),
  ...both('ear', (_s, x) => head([0.91 * x, 0.3, -0.13])),
  // Follow-up #45 (SPEC §49.3): the cheek's apple, about 4.7 cm out, 1 cm below and 3 cm behind the nose tip (the skin
  // bake's cheek zone), for hands that touch or make up another face.
  ...both('cheek', (_s, x) => head([0.52 * x, -0.12, 0.95])),
  nape: { a: 'neck_01', b: 'head', t: 0.5, frame: 'neck_01', r: ['neck', [0, 0, -1]] },
  chest: { a: 'spine_03', b: 'neck_01', t: 0.42, frame: 'spine_03', r: ['chest', [0, 0, 1]] },
  belly: { a: 'spine_01', b: 'spine_02', t: 0.5, frame: 'spine_01', off: [0, 0, 0.035], r: ['belly', [0, 0, 1.22]] },
  lower_back: { a: 'spine_01', frame: 'spine_01', r: ['spine', [0, 0, -0.29]] },
  ...both('shoulder', (s) => ({ a: `upperarm_${s}`, frame: 'spine_03', r: [`upperarm_${s}`, [0, 1.1, 0]] })),
  ...both('hip', (s, x) => ({ a: `thigh_${s}`, b: `thigh_${s === 'l' ? 'r' : 'l'}`, t: 0.1, frame: 'pelvis', r: ['pelvis', [0.77 * x, 0.5, 0]] })),
  // The skin of the glutes is 0.67 (female) / 0.25 (male) glute radii behind this centre: the proxy radius does not
  // follow the female glutes' projection.
  ...both('buttock', (s) => ({ a: `thigh_${s}`, b: 'pelvis', t: 0.25, frame: 'pelvis', off: [0, -0.015, -0.07], r: [`glute_${s}`, [0, 0, -0.67]], sexScale: { male: 0.38 } })),
  ...both('thigh', (s) => ({ a: `thigh_${s}`, b: `calf_${s}`, t: 0.5, frame: `thigh_${s}`, r: [`thigh_${s}`, [0, 0, 1.42]] })),
  ...both('knee', (s) => ({ a: `calf_${s}`, frame: `calf_${s}`, r: [`shin_${s}`, [0, 0, 1.06]] })),
};

/** What the landmarks need of a body: its proxy radii, rest rotations and rest palm normals. */
export interface LandmarkBody {
  sex: Sex;
  /** Contact proxy radii (proxies.ts proxyRadii), in the units of the posed positions. */
  radii: Readonly<Record<string, number>>;
  /** Rest world rotations (bind space: character axes) by bone. */
  restRotations: ReadonlyMap<string, Quaternion>;
  /** Palm normal (out of the palm) in character space at rest, per side. */
  palm: Readonly<Record<HandSide, Vector3>>;
  /** Factor on the fixed (metre) offsets: the body's height scale where positions are scaled by it (default 1). */
  scale?: number;
}

/** A posed skeleton: world positions and rotations by bone (undefined: no such bone). */
export interface PosedBones {
  pos(bone: string): Vector3 | undefined;
  rot(bone: string): Quaternion | undefined;
}

/** Character axes turned by a bone's rotation away from rest (in the space of the posed rotations). */
export function carried(body: LandmarkBody, pose: PosedBones, bone: string): Quaternion {
  const w = pose.rot(bone) ?? new Quaternion();
  return w.clone().multiply((body.restRotations.get(bone) ?? new Quaternion()).clone().invert());
}

export const isLandmark = (name: string): boolean => name in LANDMARKS;
/** True for a landmark on the head (the face, the crown, the ears: it turns with the look-at). */
export const isFaceLandmark = (name: string): boolean => LANDMARKS[name]?.frame === 'head';
/** The palm a landmark name stands for (`hand_l` → 'l'), or null. */
export const palmOf = (name: string): HandSide | null => (name === 'hand_l' ? 'l' : name === 'hand_r' ? 'r' : null);

/** A landmark (or a hand's palm, `hand_l` / `hand_r`) on a posed body: the point and the frame offsets are given in. */
export function landmark(body: LandmarkBody, pose: PosedBones, name: string): { point: Vector3; frame: Quaternion } {
  const hand = palmOf(name);
  if (hand) return { point: palmPoint(body, pose, hand), frame: carried(body, pose, `hand_${hand}`) };
  const def = LANDMARKS[name];
  if (!def) throw new Error(`reach: unknown landmark "${name}" (known: ${[...Object.keys(LANDMARKS), 'hand_l', 'hand_r'].join(', ')})`);
  const at = (b: string): Vector3 => {
    const v = pose.pos(b);
    if (!v) throw new Error(`reach: landmark ${name} needs bone ${b}`);
    return v.clone();
  };
  const point = def.b ? at(def.a).lerp(at(def.b), def.t ?? 0.5) : at(def.a);
  const frame = carried(body, pose, def.frame);
  const local = new Vector3(...(def.off ?? [0, 0, 0])).multiplyScalar(body.scale ?? 1);
  if (def.r) local.add(new Vector3(...def.r[1]).multiplyScalar((body.radii[def.r[0]] ?? 0) * (def.sexScale?.[body.sex] ?? 1)));
  return { point: point.add(local.applyQuaternion(frame)), frame };
}

/** The palm's surface point: halfway along the hand, out of the palm by half the hand's thickness. */
export function palmPoint(body: LandmarkBody, pose: PosedBones, side: HandSide): Vector3 {
  const wrist = pose.pos(`hand_${side}`) ?? new Vector3();
  const knuckle = pose.pos(`middle_01_${side}`) ?? wrist;
  const normal = body.palm[side].clone().applyQuaternion(carried(body, pose, `hand_${side}`));
  return wrist.clone().lerp(knuckle, 0.5).addScaledVector(normal, 0.5 * (body.radii[`hand_${side}`] ?? 0.03));
}

/**
 * Follow-up #44: a palm goal inside the other arm's forearm or upper arm, thicker on this body than on the authored one
 * (a heavier or more muscular body's crossed arms), goes out onto that limb's surface, by at most the limb's extra
 * radius (`radii` this body's proxy radii, `authored` the same height's default body's). In place; returns the goal.
 */
export function clearOtherArm(goal: Vector3, pose: PosedBones, radii: Readonly<Record<string, number>>, authored: Readonly<Record<string, number>>, side: HandSide): Vector3 {
  const o = side === 'l' ? 'r' : 'l';
  const limbs: ReadonlyArray<[string, string, string]> = [[`forearm_${o}`, `lowerarm_${o}`, `hand_${o}`], [`upperarm_${o}`, `upperarm_${o}`, `lowerarm_${o}`]];
  for (const [limb, from, to] of limbs) {
    const r = radii[limb] ?? 0;
    const extra = r - (authored[limb] ?? r);
    const a = pose.pos(from);
    const b = pose.pos(to);
    if (extra <= 1e-4 || !a || !b) continue;
    const ab = b.clone().sub(a);
    const u = Math.min(1, Math.max(0, goal.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-12)));
    const away = goal.clone().sub(a.clone().addScaledVector(ab, u));
    const d = away.length();
    if (d >= r || d < 1e-6) continue;
    goal.addScaledVector(away.divideScalar(d), Math.min(r - d, extra));
  }
  return goal;
}

/** The rest palm normal of a side from rest positions (as the audit measures it: along × (index − pinky), mirrored right). */
export function restPalmNormal(rest: (bone: string) => Vector3 | undefined, side: HandSide): Vector3 {
  const p = (b: string): Vector3 => rest(b)?.clone() ?? new Vector3();
  const along = p(`middle_01_${side}`).sub(p(`hand_${side}`)).normalize();
  const knuckles = p(`index_01_${side}`).sub(p(`pinky_01_${side}`));
  knuckles.addScaledVector(along, -knuckles.dot(along)).normalize();
  return new Vector3().crossVectors(along, knuckles).multiplyScalar(side === 'l' ? 1 : -1).normalize();
}

/** `_l` ↔ `_r` of a landmark name (others unchanged). */
export function mirrorLandmark(name: string): string {
  if (name.endsWith('_l')) return `${name.slice(0, -2)}_r`;
  if (name.endsWith('_r')) return `${name.slice(0, -2)}_l`;
  return name;
}

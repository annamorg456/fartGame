// Contact proxies (SPEC §41, CLIP1): the 12 body proxy capsules of §28.3 plus the parts contacts need on their own —
// neck, glutes, bust (female), belly, feet and hands — each tagged with a region, soft or rigid, and the correction
// that removes a penetration there (root, spine, head, or one limb's IK). Radii are refitted from the body shape
// through capsules.ts (BODY1/BODY2 sliders, B10 `proxy-radii`); the parts that sit off the bone line (glutes, bust,
// belly) are offset in a body frame built from the joints, so they follow every pose. Pure: no three.js.
import type { BodyParams, Sex } from '../../character/body/params.ts';
import { CAPSULES, type CapsuleEnd, type CapsuleGroup, capsuleEnd, capsuleRadius } from '../../character/proxy/capsules.ts';

export type Vec3 = [number, number, number];

export type ContactRegion =
  | 'head' | 'neck' | 'chest' | 'bust' | 'belly' | 'hips' | 'glute' | 'thigh' | 'shin' | 'foot' | 'upperarm' | 'forearm' | 'hand';

/** What moves to remove a penetration of this part (SPEC §41 order: soft first, then limbs, spine and head, root). */
export type CorrectionKind = 'root' | 'spine' | 'head' | 'arm_l' | 'arm_r' | 'leg_l' | 'leg_r';

/** A frame built from joints: x = the body's left, y = up along the bones, z = forward. */
export type BodyFrame = 'pelvis' | 'abdomen' | 'chest';

export interface ProxyDef {
  id: string;
  region: ContactRegion;
  soft: boolean;
  correction: CorrectionKind;
  a: CapsuleEnd;
  /** Absent: a sphere at `a`. */
  b?: CapsuleEnd;
  /** Radius = the group's capsule radius × k. */
  radius: { group: CapsuleGroup; k: number };
  /** Both ends moved by this offset (m at height 1) in a body frame. */
  offset?: { frame: BodyFrame; v: Vec3 };
  sex?: Sex;
  /** Shown in the contacts list ("right hand"). */
  label: string;
}

const BASE: Record<string, Pick<ProxyDef, 'region' | 'soft' | 'correction' | 'label'>> = {
  pelvis: { region: 'hips', soft: true, correction: 'root', label: 'hips' },
  spine: { region: 'belly', soft: true, correction: 'spine', label: 'waist' },
  chest: { region: 'chest', soft: false, correction: 'spine', label: 'chest' },
  head: { region: 'head', soft: false, correction: 'head', label: 'head' },
  thigh_l: { region: 'thigh', soft: true, correction: 'root', label: 'left thigh' },
  thigh_r: { region: 'thigh', soft: true, correction: 'root', label: 'right thigh' },
  shin_l: { region: 'shin', soft: false, correction: 'leg_l', label: 'left shin' },
  shin_r: { region: 'shin', soft: false, correction: 'leg_r', label: 'right shin' },
  upperarm_l: { region: 'upperarm', soft: true, correction: 'arm_l', label: 'left upper arm' },
  upperarm_r: { region: 'upperarm', soft: true, correction: 'arm_r', label: 'right upper arm' },
  forearm_l: { region: 'forearm', soft: false, correction: 'arm_l', label: 'left forearm' },
  forearm_r: { region: 'forearm', soft: false, correction: 'arm_r', label: 'right forearm' },
};

const side = (s: 'l' | 'r'): ProxyDef[] => {
  const name = s === 'l' ? 'left' : 'right';
  const x = s === 'l' ? 1 : -1;
  return [
    {
      id: `glute_${s}`, region: 'glute', soft: true, correction: 'root', label: 'glutes',
      a: { bone: `thigh_${s}`, toward: 'pelvis', t: 0.25 }, radius: { group: 'pelvis', k: 0.7 },
      offset: { frame: 'pelvis', v: [0, -0.015, -0.07] },
    },
    {
      id: `bust_${s}`, region: 'bust', soft: true, correction: 'spine', label: 'chest', sex: 'female',
      a: { bone: 'spine_03', toward: 'neck_01', t: 0.3 }, radius: { group: 'chest', k: 0.42 },
      offset: { frame: 'chest', v: [0.08 * x, -0.02, 0.085] },
    },
    {
      id: `foot_${s}`, region: 'foot', soft: false, correction: `leg_${s}`, label: `${name} foot`,
      a: { bone: `foot_${s}`, toward: `ball_${s}`, t: 0.25 }, b: { bone: `ball_${s}` }, radius: { group: 'shin', k: 0.5 },
    },
    {
      id: `hand_${s}`, region: 'hand', soft: false, correction: `arm_${s}`, label: `${name} hand`,
      a: { bone: `hand_${s}` }, b: { bone: `middle_01_${s}`, from: `hand_${s}`, extend: 0.9 }, radius: { group: 'forearm', k: 0.85 },
    },
  ];
};

export const PROXY_DEFS: readonly ProxyDef[] = [
  ...CAPSULES.map((c): ProxyDef => ({ id: c.id, a: c.a, b: c.b, radius: { group: c.group, k: 1 }, ...(BASE[c.id] as Pick<ProxyDef, 'region' | 'soft' | 'correction' | 'label'>) })),
  { id: 'neck', region: 'neck', soft: false, correction: 'head', label: 'neck', a: { bone: 'neck_01' }, b: { bone: 'head' }, radius: { group: 'head', k: 0.5 } },
  {
    id: 'belly', region: 'belly', soft: true, correction: 'spine', label: 'belly',
    a: { bone: 'spine_01', toward: 'spine_02', t: 0.5 }, radius: { group: 'spine', k: 0.8 }, offset: { frame: 'abdomen', v: [0, 0, 0.035] },
  },
  ...side('l'),
  ...side('r'),
];

/** Proxy ids whose own pairs are tested for self-penetration (limbs into the body and into the other limbs). */
export const SELF_PAIRS: ReadonlyArray<readonly [string, string]> = (() => {
  const out: Array<[string, string]> = [];
  const torso = ['head', 'chest', 'spine', 'belly', 'pelvis', 'glute_l', 'glute_r', 'bust_l', 'bust_r'];
  for (const s of ['l', 'r'] as const) {
    const o = s === 'l' ? 'r' : 'l';
    for (const part of [`hand_${s}`, `forearm_${s}`]) {
      for (const other of [...torso, 'thigh_l', 'thigh_r', `shin_${o}`, `foot_${o}`, `hand_${o}`, `forearm_${o}`]) out.push([part, other]);
    }
    for (const part of [`foot_${s}`, `shin_${s}`]) for (const other of [`thigh_${o}`, `shin_${o}`, `foot_${o}`, 'head']) out.push([part, other]);
  }
  // Each unordered pair once.
  const seen = new Set<string>();
  return out.filter(([a, b]) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
})();

export interface ContactProxy {
  id: string;
  region: ContactRegion;
  soft: boolean;
  correction: CorrectionKind;
  label: string;
  /** World segment (a = b for a sphere). */
  a: Vec3;
  b: Vec3;
  radius: number;
}

/** Radii of every contact proxy for a body (m, scaled by height): refit when the body changes. */
export function proxyRadii(body: BodyParams, sex: Sex): Record<string, number> {
  const out: Record<string, number> = {};
  for (const def of PROXY_DEFS) {
    if (def.sex && def.sex !== sex) continue;
    let r = capsuleRadius(def.radius.group, body, sex) * def.radius.k;
    // The bust follows the chest slider more than the ribcage does.
    if (def.region === 'bust') r *= 1 + 0.25 * Math.min(1, Math.max(-1, body.chest || 0));
    out[def.id] = r;
  }
  return out;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const FRAME_BONES: Record<BodyFrame, { left: [string, string]; up: [string, string] }> = {
  pelvis: { left: ['thigh_l', 'thigh_r'], up: ['pelvis', 'spine_01'] },
  abdomen: { left: ['thigh_l', 'thigh_r'], up: ['spine_01', 'spine_03'] },
  chest: { left: ['upperarm_l', 'upperarm_r'], up: ['spine_03', 'neck_01'] },
};

/** The body frame's axes [left, up, forward] from the joints, or null when a bone is missing or degenerate. */
export function bodyFrame(frame: BodyFrame, joint: (bone: string) => Vec3 | null): [Vec3, Vec3, Vec3] | null {
  const def = FRAME_BONES[frame];
  const l0 = joint(def.left[0]);
  const l1 = joint(def.left[1]);
  const u0 = joint(def.up[0]);
  const u1 = joint(def.up[1]);
  if (!l0 || !l1 || !u0 || !u1) return null;
  const up = norm(sub(u1, u0));
  const rawLeft = sub(l0, l1);
  const left = norm(sub(rawLeft, [up[0] * dot(rawLeft, up), up[1] * dot(rawLeft, up), up[2] * dot(rawLeft, up)]));
  if (dot(up, up) < 0.5 || dot(left, left) < 0.5) return null;
  return [left, up, cross(left, up)];
}

/**
 * World contact proxies of one posed body. `joint` returns bone world positions; `radii` comes from proxyRadii;
 * `scale` is the body's height factor (the offsets are authored at height 1).
 */
export function buildProxies(joint: (bone: string) => Vec3 | null, radii: Readonly<Record<string, number>>, scale = 1): ContactProxy[] {
  const frames = new Map<BodyFrame, [Vec3, Vec3, Vec3] | null>();
  const frameOf = (f: BodyFrame): [Vec3, Vec3, Vec3] | null => {
    if (!frames.has(f)) frames.set(f, bodyFrame(f, joint));
    return frames.get(f) ?? null;
  };
  const out: ContactProxy[] = [];
  for (const def of PROXY_DEFS) {
    const radius = radii[def.id];
    if (radius === undefined) continue;
    let a = capsuleEnd(def.a, joint);
    let b = def.b ? capsuleEnd(def.b, joint) : a;
    if (!a || !b) continue;
    if (def.offset) {
      const axes = frameOf(def.offset.frame);
      if (!axes) continue;
      const [x, y, z] = def.offset.v;
      const [l, u, f] = axes;
      const d: Vec3 = [
        (l[0] * x + u[0] * y + f[0] * z) * scale, (l[1] * x + u[1] * y + f[1] * z) * scale, (l[2] * x + u[2] * y + f[2] * z) * scale,
      ];
      a = [a[0] + d[0], a[1] + d[1], a[2] + d[2]];
      b = [b[0] + d[0], b[1] + d[1], b[2] + d[2]];
    }
    out.push({ id: def.id, region: def.region, soft: def.soft, correction: def.correction, label: def.label, a, b, radius });
  }
  return out;
}

/** Bones whose world positions buildProxies reads. */
export const PROXY_BONES: readonly string[] = (() => {
  const set = new Set<string>();
  const add = (e: CapsuleEnd): void => {
    set.add(e.bone);
    if (e.from) set.add(e.from);
    if (e.toward) set.add(e.toward);
  };
  for (const def of PROXY_DEFS) {
    add(def.a);
    if (def.b) add(def.b);
  }
  for (const f of Object.values(FRAME_BONES)) for (const bone of [...f.left, ...f.up]) set.add(bone);
  return [...set];
})();

/** The part of a limb a contact is on: the first quarter of a forearm or shin is the elbow or the knee. */
export function partLabel(proxy: Pick<ContactProxy, 'id' | 'label'>, along: number): string {
  if (along > 0.25) return proxy.label;
  if (proxy.id === 'forearm_l') return 'left elbow';
  if (proxy.id === 'forearm_r') return 'right elbow';
  if (proxy.id === 'shin_l') return 'left knee';
  if (proxy.id === 'shin_r') return 'right knee';
  return proxy.label;
}

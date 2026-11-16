// QR3 (SPEC §43.3): overlapping action as a procedural filter on the upper-body chains. The pose a moment ago
// (t − 0.1 s, the same pure evaluation) and now give each bone's motion in the character's space; the head and neck
// run a little ahead of it (lead), the clavicles, arms and hands a growing share behind it (lag), so the head leads,
// arms follow and hands settle last. Bones are processed parent first in character space and turned back into local
// rotations, so a lagging arm on a turning chest drags behind the chest. Pure quaternion math on [x, y, z, w].

type Quat = [number, number, number, number];

/** Seconds between the two evaluations. */
export const OVERLAP_DELTA = 0.1;
/** Largest change a bone gets (radians). */
export const OVERLAP_CAP = (20 * Math.PI) / 180;

/** The chain, parent first: [bone, parent] (the pelvis is the chain's root, untouched). */
export const OVERLAP_CHAIN: ReadonlyArray<readonly [string, string | null]> = [
  ['pelvis', null], ['spine_01', 'pelvis'], ['spine_02', 'spine_01'], ['spine_03', 'spine_02'],
  ['neck_01', 'spine_03'], ['head', 'neck_01'],
  ['clavicle_l', 'spine_03'], ['upperarm_l', 'clavicle_l'], ['lowerarm_l', 'upperarm_l'], ['hand_l', 'lowerarm_l'],
  ['clavicle_r', 'spine_03'], ['upperarm_r', 'clavicle_r'], ['lowerarm_r', 'upperarm_r'], ['hand_r', 'lowerarm_r'],
];

/** Share of the motion a bone lags (> 0) or leads (< 0) by. */
export const OVERLAP_FACTORS: Readonly<Record<string, number>> = {
  neck_01: -0.1, head: -0.25,
  clavicle_l: 0.15, upperarm_l: 0.3, lowerarm_l: 0.45, hand_l: 0.65,
  clavicle_r: 0.15, upperarm_r: 0.3, lowerarm_r: 0.45, hand_r: 0.65,
};

export function mul(a: Readonly<Quat>, b: Readonly<Quat>): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    ax * bw + aw * bx + ay * bz - az * by,
    ay * bw + aw * by + az * bx - ax * bz,
    az * bw + aw * bz + ax * by - ay * bx,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export const inv = (q: Readonly<Quat>): Quat => [-q[0], -q[1], -q[2], q[3]];

/** a moved toward b by `k` (k < 0 extrapolates away from b), the change capped at `cap` radians. */
export function toward(a: Readonly<Quat>, b: Readonly<Quat>, k: number, cap = OVERLAP_CAP): Quat {
  let d = mul(inv(a), b);
  if (d[3] < 0) d = [-d[0], -d[1], -d[2], -d[3]];
  const s = Math.hypot(d[0], d[1], d[2]);
  if (s < 1e-9 || k === 0) return [a[0], a[1], a[2], a[3]];
  let angle = 2 * Math.atan2(s, d[3]) * k;
  if (Math.abs(angle) > cap) angle = Math.sign(angle) * cap;
  const h = angle / 2;
  const f = Math.sin(h) / s;
  return mul(a, [d[0] * f, d[1] * f, d[2] * f, Math.cos(h)]);
}

/**
 * New local rotations for the lagging and leading bones. `now` and `before` are local rotations by bone (missing bones
 * break the chain below them); `amount` scales every factor. Returns only the bones that change.
 */
export function overlapLocals(now: ReadonlyMap<string, Readonly<Quat>>, before: ReadonlyMap<string, Readonly<Quat>>, amount: number,
  factors: Readonly<Record<string, number>> = OVERLAP_FACTORS): Map<string, Quat> {
  const out = new Map<string, Quat>();
  if (!(amount > 0)) return out;
  // Character-space rotations: now, a moment ago, and after the filter.
  const mNow = new Map<string, Quat>();
  const mBefore = new Map<string, Quat>();
  const mNew = new Map<string, Quat>();
  for (const [bone, parent] of OVERLAP_CHAIN) {
    const ln = now.get(bone);
    const lb = before.get(bone);
    if (!ln || !lb) continue;
    const pn = parent ? mNow.get(parent) : undefined;
    const pb = parent ? mBefore.get(parent) : undefined;
    const pnew = parent ? mNew.get(parent) : undefined;
    if (parent && (!pn || !pb || !pnew)) continue;
    const wn = pn ? mul(pn, ln) : [ln[0], ln[1], ln[2], ln[3]] as Quat;
    const wb = pb ? mul(pb, lb) : [lb[0], lb[1], lb[2], lb[3]] as Quat;
    mNow.set(bone, wn);
    mBefore.set(bone, wb);
    const k = (factors[bone] ?? 0) * amount;
    const target = k === 0 ? wn : toward(wn, wb, k);
    // Unfiltered bones keep their local rotation under a filtered parent (the chest carries on as animated).
    const local = k === 0 ? [ln[0], ln[1], ln[2], ln[3]] as Quat : pnew ? mul(inv(pnew), target) : target;
    mNew.set(bone, pnew ? mul(pnew, local) : local);
    if (k !== 0) out.set(bone, local);
  }
  return out;
}

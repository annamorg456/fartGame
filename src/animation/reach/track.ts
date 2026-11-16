// Hand contact tracks (follow-up #44, SPEC §48): what cliplib records of a clip's reach-keyed hands so the runtime
// can keep their contacts on any base and body (reach/apply.ts). A track holds samples of where the clip's palm is
// RELATIVE to the landmark(s) its reach keys name, measured on the built clip (its own trunk, the default body), with
// the keys' reach weight, where it is relative to its own shoulder in the chest's frame (where the clip's arm puts it),
// and per landmark how its frame was turned against the chest. Replayed on another base or body, the landmark is found
// on the live skeleton: the contact goal. The shoulder offset tells drift (the landmark moved against the chest:
// another base, another body) from the hand still being on its way (a block blending in, an inertial transition), so
// only the drift is corrected and blends keep their paths; a landmark turned far from its authored turn (a head the
// look-at swung round) lets the hand go, since a hand that only moves would poke the turned face. On the clip's own
// base nothing moves. Samples are kept only where linear interpolation between
// them would be off (cliplib/meta.ts HAND_REACH_TOLERANCE), so tracks stay small. Pure data and sampling.

export type ReachSex = 'female' | 'male';
export type ReachSide = 'l' | 'r';
export type Offset = [number, number, number];

/**
 * One hand's track. `to`: the landmarks it names (landmarks.ts, or the other palm `hand_l` / `hand_r`). `s`: samples in
 * time order, each [t, w, ax, ay, az, i, x, y, z]: seconds into the clip, the reach weight 0–1, the palm's offset from
 * the clavicle joint of its side in the chest's (spine_03) carried frame, a landmark index into `to` and the palm's
 * offset in that landmark's frame (m at the authored height); while a key blend moves the hand between two landmarks
 * [..., j, x, y, z, u] follows (u = the second one's share). `turn`: per landmark of `to`, its frame's turn against
 * the chest's while the hand reaches it (a rotation vector, radians; the clip's own nods stay within a few degrees).
 * Outside the samples the hand is free.
 */
export interface HandReachTrack {
  to: string[];
  turn: number[][];
  s: number[][];
}

/** Manifest field `handReach` (src/assets/manifest.ts): per sex and side. */
export type HandReachInfo = Partial<Record<ReachSex, Partial<Record<ReachSide, HandReachTrack>>>>;

/** One landmark a sample's palm follows. */
export interface ReachAnchor {
  to: string;
  offset: Offset;
  share: number;
}

const FIRST = 5;
const SECOND = 9;
const SHARE = 13;

/** The palm's offset from its shoulder (clavicle joint, chest frame) in a sample. */
export const sampleArm = (sample: readonly number[]): Offset => [sample[2] ?? 0, sample[3] ?? 0, sample[4] ?? 0];

/** The anchors of one sample (an unknown landmark index is skipped). */
export function sampleAnchors(track: HandReachTrack, sample: readonly number[]): ReachAnchor[] {
  const out: ReachAnchor[] = [];
  const two = sample.length > SHARE;
  const u = two ? Math.min(1, Math.max(0, sample[SHARE] ?? 0)) : 0;
  const push = (k: number, share: number): void => {
    const to = track.to[sample[k] ?? -1];
    const at = (n: number): number => sample[k + n] ?? 0;
    if (to !== undefined && share > 0) out.push({ to, offset: [at(1), at(2), at(3)], share });
  };
  push(FIRST, 1 - u);
  if (two) push(SECOND, u);
  return out;
}

/** A landmark's authored turn against the chest (rotation vector; none recorded: no turn). */
export const landmarkTurn = (track: HandReachTrack, to: string): Offset => {
  const r = track.turn[track.to.indexOf(to)];
  return [r?.[0] ?? 0, r?.[1] ?? 0, r?.[2] ?? 0];
};

/**
 * Encodes one sample (see HandReachTrack; anchors past the second are dropped, shares normalized over the two). A new
 * landmark gets its slot in `to` and `turn` (`turnOf` gives its turn).
 */
export function encodeSample(track: HandReachTrack, t: number, w: number, arm: Offset, anchors: readonly ReachAnchor[], round = (v: number): number => v,
  turnOf: (to: string) => Offset = () => [0, 0, 0]): number[] {
  const index = (to: string): number => {
    let i = track.to.indexOf(to);
    if (i < 0) {
      i = track.to.push(to) - 1;
      track.turn[i] = turnOf(to).map(round);
    }
    return i;
  };
  const [a, b] = anchors;
  if (!a) throw new Error('reach track: a sample needs an anchor');
  const out = [round(t), round(w), ...arm.map(round), index(a.to), ...a.offset.map(round)];
  if (b && b.share > 0) out.push(index(b.to), ...b.offset.map(round), round(b.share / (a.share + b.share)));
  return out;
}

/** Where a track is at time t: the two samples around it and the blend between them (null outside the track). */
export interface TrackAt {
  a: readonly number[];
  b: readonly number[];
  /** 0 = a, 1 = b. */
  u: number;
  /** Interpolated weight. */
  w: number;
}

/** The samples around time t and the reach weight there (null before the first or after the last sample, or w ≈ 0). */
export function trackAt(track: HandReachTrack | undefined, t: number): TrackAt | null {
  const s = track?.s;
  if (!s || s.length === 0 || !Number.isFinite(t)) return null;
  const time = (k: number): number => s[k]?.[0] ?? 0;
  if (t < time(0) || t > time(s.length - 1)) return null;
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (time(mid) <= t) lo = mid;
    else hi = mid;
  }
  const a = s[lo]!;
  const b = s[hi]!;
  const u = time(hi) > time(lo) ? Math.min(1, Math.max(0, (t - time(lo)) / (time(hi) - time(lo)))) : 0;
  const w = (a[1] ?? 0) + ((b[1] ?? 0) - (a[1] ?? 0)) * u;
  return w > 1e-4 ? { a, b, u, w: Math.min(1, w) } : null;
}

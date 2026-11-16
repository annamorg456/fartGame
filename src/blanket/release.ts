// Releases of trapped gas (SPEC §38.2, BL3): derived events when the blanket opens, plus manual ones on the blanket's
// Events row. A release resets the trapped amount and lets it out as one burst from the opening, sized by G at that
// moment; the nearest faces react first (the lifter gags). Derived releases come from the blanket's evaluated values
// (a side lift crossing 0.4, the cover dropping by more than 0.2 within 0.5 s) and from explicit openings the app
// passes in (get out / jump out, the yank clip, kneeling in at the foot). Pure: no three.js, no React.
import type { SceneEvent } from '../animation/timeline/model.ts';
import { type ClothOpening, openingNear } from './cloth/openings.ts';
import type { BedSupport } from './model.ts';
import {
  type CoverState, coverEdgeZ, GAS_EPS, gasCentroid, gasPalette, OPEN_LIFT, trappedAmount, type TrappedFart,
} from './trappedGas.ts';

type Id = string;

/** The cover dropping by more than this within RELEASE_DROP_WINDOW seconds opens the blanket. */
export const RELEASE_DROP = 0.2;
export const RELEASE_DROP_WINDOW = 0.5;
/** Derived openings closer than this merge into the earliest; a manual release this close replaces them. */
export const RELEASE_MERGE = 0.75;
/** Sampling rate of the opening detection (the frame grid). */
export const RELEASE_HZ = 30;

export type ReleaseCause = 'lift-l' | 'lift-r' | 'cover' | 'action' | 'yank' | 'foot' | 'manual';
/** Where the gas comes out: a side hem, the head end (cover thrown back) or the foot end. */
export type ReleaseSide = 'l' | 'r' | 'head' | 'foot';

export interface ReleaseCandidate {
  t: number;
  cause: ReleaseCause;
  side: ReleaseSide;
  /** Who opened it, when known (the bed action's or clip's character). */
  lifterId: Id | null;
  /** Manual releases: the event on the blanket's Events row. */
  eventId?: Id;
  /** BLQ2: where the baked cloth opened (bed space); absent = from the side and the gas (releaseOrigin). */
  origin?: [number, number, number];
}

export interface Release extends ReleaseCandidate {
  /** Stable while the opening exists: `<blanket>~<cause>~<frame>` (derived) or the manual event id. */
  id: string;
  blanketId: Id;
  /** G just before the release (what comes out). */
  amount: number;
  /** Bed-space point the burst comes out of. */
  origin: [number, number, number];
  palette: SceneEvent['palette'];
  seed: number;
  manual: boolean;
}

const frameOf = (t: number): number => Math.round(t * RELEASE_HZ);

/** Upward crossings of `threshold` by a sampled value over [from, to] (refined by bisection between frames). */
export function upwardCrossings(value: (t: number) => number, from: number, to: number, threshold = OPEN_LIFT): number[] {
  const out: number[] = [];
  const n = Math.max(1, Math.ceil((to - from) * RELEASE_HZ));
  let prevT = from;
  let prev = value(from);
  for (let i = 1; i <= n; i++) {
    const t = Math.min(to, from + i / RELEASE_HZ);
    const v = value(t);
    if (prev <= threshold && v > threshold) {
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2;
        if (value(mid) > threshold) hi = mid;
        else lo = mid;
      }
      out.push(Math.round(hi * 1e4) / 1e4);
    }
    prevT = t;
    prev = v;
  }
  return out;
}

/**
 * Times the cover drops by more than RELEASE_DROP within RELEASE_DROP_WINDOW: the first frame where
 * cover(t − window) − cover(t) exceeds it; it re-arms once the condition has been false again.
 */
export function coverDrops(cover: (t: number) => number, from: number, to: number): number[] {
  const out: number[] = [];
  const n = Math.max(0, Math.ceil((to - from) * RELEASE_HZ));
  let armed = true;
  for (let i = 0; i <= n; i++) {
    const t = Math.min(to, from + i / RELEASE_HZ);
    const drop = cover(Math.max(from, t - RELEASE_DROP_WINDOW)) - cover(t);
    if (drop > RELEASE_DROP) {
      if (armed) out.push(Math.round(t * 1e4) / 1e4);
      armed = false;
    } else {
      armed = true;
    }
  }
  return out;
}

/**
 * BLQ2 (§44.2): openings of the baked cloth as release candidates (a side hem, the head hem thrown back, the foot hem
 * lifted), coming out where the cloth opened, at mattress height plus 18 cm.
 */
export function clothCandidates(support: BedSupport, openings: readonly ClothOpening[]): ReleaseCandidate[] {
  return openings.map((o) => ({
    t: o.t, cause: o.hem === 'l' ? 'lift-l' : o.hem === 'r' ? 'lift-r' : o.hem === 'foot' ? 'foot' : 'cover',
    side: o.hem, lifterId: null, origin: [o.x, support.top + 0.18, o.z],
  }));
}

/** Explicit openings take the place of the nearest cloth opening (within CLOTH_MATCH s) when the cloth is baked. */
export const CLOTH_MATCH = 0.6;

export function placeOnCloth(candidates: readonly ReleaseCandidate[], support: BedSupport, openings: readonly ClothOpening[]): ReleaseCandidate[] {
  return candidates.map((c) => {
    const near = openingNear(openings, c.t, CLOTH_MATCH);
    return near ? { ...c, origin: [near.x, support.top + 0.18, near.z] } : c;
  });
}

/** Derived openings from the blanket's evaluated values over [from, to]. */
export function valueOpenings(state: (t: number) => CoverState, from: number, to: number): ReleaseCandidate[] {
  const out: ReleaseCandidate[] = [];
  for (const t of upwardCrossings((x) => state(x).sideLiftL, from, to)) out.push({ t, cause: 'lift-l', side: 'l', lifterId: null });
  for (const t of upwardCrossings((x) => state(x).sideLiftR, from, to)) out.push({ t, cause: 'lift-r', side: 'r', lifterId: null });
  for (const t of coverDrops((x) => state(x).cover, from, to)) out.push({ t, cause: 'cover', side: 'head', lifterId: null });
  return out;
}

/**
 * §49.2 (follow-up #45): the derived (value) openings outside a baked range [from, to] of a timeline of `duration`
 * seconds: before the bake window and after it, where the cloth's own openings are not known (a keyed lift after the
 * window still lets the trapped gas out). Nothing when the bake covers the whole timeline (from 0, to within a frame
 * of the end), so a fully baked blanket releases exactly as before.
 */
export function valueOpeningsOutside(state: (t: number) => CoverState, range: { from: number; to: number }, duration: number): ReleaseCandidate[] {
  const out: ReleaseCandidate[] = [];
  if (range.from > 1e-6) out.push(...valueOpenings(state, 0, range.from));
  // The bake's last frame is on the 30 Hz grid: a remainder under one frame is covered.
  if (range.to < duration - 1 / RELEASE_HZ) out.push(...valueOpenings(state, range.to, duration));
  return out;
}

/** Explicit causes win over value crossings at the same opening (they know the lifter). */
const PRIORITY: Readonly<Record<ReleaseCause, number>> = { manual: 0, yank: 1, foot: 2, action: 3, 'lift-l': 4, 'lift-r': 4, cover: 5 };

/**
 * Merges candidates: openings closer than RELEASE_MERGE become one (the earliest time, the most explicit cause and a
 * known lifter); derived openings within RELEASE_MERGE of a manual release are dropped (the manual one replaces them).
 */
export function mergeOpenings(candidates: readonly ReleaseCandidate[]): ReleaseCandidate[] {
  const manual = candidates.filter((c) => c.cause === 'manual').sort((a, b) => a.t - b.t);
  const derived = candidates
    .filter((c) => c.cause !== 'manual' && !manual.some((m) => Math.abs(m.t - c.t) < RELEASE_MERGE))
    .sort((a, b) => a.t - b.t || PRIORITY[a.cause] - PRIORITY[b.cause]);
  const merged: ReleaseCandidate[] = [];
  let group: ReleaseCandidate[] = [];
  const flush = (): void => {
    if (!group.length) return;
    const best = [...group].sort((a, b) => PRIORITY[a.cause] - PRIORITY[b.cause] || a.t - b.t)[0]!;
    const lifter = best.lifterId ?? group.find((g) => g.lifterId)?.lifterId ?? null;
    merged.push({ ...best, t: group[0]!.t, lifterId: lifter });
    group = [];
  };
  for (const c of derived) {
    if (group.length && c.t - group[0]!.t >= RELEASE_MERGE) flush();
    group.push(c);
  }
  flush();
  return [...merged, ...manual].sort((a, b) => a.t - b.t);
}

const hashString = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Bed-space point the gas comes out of for an opening (gas centroid or the bed center when unknown). */
export function releaseOrigin(support: BedSupport, side: ReleaseSide, gas: { x: number; z: number } | null, cover: number): [number, number, number] {
  const half = support.width / 2;
  const footZ = support.centerZ + support.length / 2;
  const x = gas?.x ?? 0;
  const z = gas?.z ?? support.centerZ;
  const y = support.top + 0.18;
  if (side === 'l') return [half + 0.06, y, z];
  if (side === 'r') return [-half - 0.06, y, z];
  if (side === 'foot') return [x, y + 0.05, footZ - 0.05];
  // Cover thrown back: out of the area that was covered, toward the head edge the cover had.
  const edge = Math.max(coverEdgeZ(support, cover), support.coverHeadZ);
  return [x, y + 0.05, Math.min(footZ - 0.1, Math.max(edge, z - 0.15))];
}

/**
 * Turns merged openings into releases: each takes G just before it (the farts since the previous release), resets it,
 * and comes out where the gas is. Derived openings with no gas are dropped (nothing comes out); manual ones stay.
 */
export function resolveReleases(
  blanketId: Id, support: BedSupport, farts: readonly TrappedFart[], openings: readonly ReleaseCandidate[],
  coverAt: (t: number) => CoverState, seed = 0,
): Release[] {
  const out: Release[] = [];
  const times: number[] = [];
  for (const o of openings) {
    const amount = trappedAmount(farts, times, o.t);
    const manual = o.cause === 'manual';
    if (!manual && amount < GAS_EPS) continue;
    const id = manual && o.eventId ? o.eventId : `${blanketId}~${o.cause}~${frameOf(o.t)}`;
    const gas = gasCentroid(farts, times, o.t);
    out.push({
      ...o, id, blanketId, amount, manual,
      origin: o.origin ?? releaseOrigin(support, o.side, gas, coverAt(Math.max(0, o.t - RELEASE_DROP_WINDOW)).cover),
      palette: gasPalette(farts, times, o.t) ?? 'green',
      seed: (seed + hashString(id)) % 2147483647,
    });
    times.push(o.t);
  }
  return out;
}

/** The release times (the trapped amount's resets). */
export const releaseTimes = (releases: readonly Release[]): number[] => releases.map((r) => r.t);

/** BLQ3 (QR12 item): the largest burst (event size scale) and how long it keeps coming out (s). */
export const RELEASE_SIZE_CAP = 1.5;
export const RELEASE_SECONDS = 1;

/**
 * Burst size for a released amount (§38.2: grows with G), as an event size scale. BLQ3: by the square root and capped,
 * so two or three trapped farts no longer fill the camera at the foot of the bed.
 */
export const burstScale = (amount: number): number => Math.min(RELEASE_SIZE_CAP, Math.max(0.4, 0.75 * Math.sqrt(Math.max(0, amount))));

/** BLQ3: how thick the burst is for a released amount (the shape's density: opacity and particle count). */
export const releaseDensity = (amount: number): number => Math.min(1.6, Math.max(0.8, 0.8 + 0.4 * Math.sqrt(Math.max(0, amount))));

/**
 * The burst of a release as a fart event (the particle spec; its frame comes from the opening). BLQ3: always the small
 * puff preset (the 400-particle big cloud filled the room from the foot of the bed), bigger and thicker with the
 * trapped amount, coming out over RELEASE_SECONDS and fading, hanging a little longer than a plain puff.
 */
export function releaseBurst(release: Release): SceneEvent {
  return {
    id: `release:${release.id}`, t: release.t, kind: 'fart', presetId: 'fart-puff',
    palette: release.palette, sizeScale: burstScale(release.amount), seed: release.seed,
    shape: { duration: RELEASE_SECONDS, curve: 'fadeOut', density: releaseDensity(release.amount), linger: 1.4 },
  };
}

/** World-ish direction (bed space) the burst leaves in: out of the side, up and back from the head, out at the foot. */
export function releaseDirection(side: ReleaseSide): [number, number, number] {
  if (side === 'l') return [1, 0.6, 0];
  if (side === 'r') return [-1, 0.6, 0];
  if (side === 'foot') return [0, 0.5, 1];
  return [0, 1, 0.3];
}

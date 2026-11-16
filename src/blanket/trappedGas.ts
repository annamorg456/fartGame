// Trapped gas under a blanket (SPEC §38.2, BL3). Farts of characters whose hips are under the cover stay under it: the
// blanket keeps a trapped amount G(t) = Σ size_i · e^(−(t − t_i)/τ) over those farts since the last release, and a
// release lets it out as one burst sized by G at that moment. Everything here is a pure function of its inputs (the
// fart events, the blanket's evaluated values and the hips estimate), so scrubbing and rendering agree. No three.js.
import type { SceneEvent } from '../animation/timeline/model.ts';
import { eventAmount } from '../particles/events.ts';
import { type BedSupport, clamp01 } from './model.ts';
import { coverSlide, foldLength } from './shape.ts';

type Id = string;

/** Decay time of trapped gas (s). */
export const GAS_TAU = 20;
/** Below this the trapped amount counts as nothing (no release burst, no ghost marker). */
export const GAS_EPS = 0.05;
/** A side lift above this opens the side (§38.2): the hips on that side are no longer under the cover. */
export const OPEN_LIFT = 0.4;
/** The hips must lie this far (m) past the fold line toward the foot to count as covered. */
const COVER_MARGIN = 0.05;

/**
 * What a fart adds to the trapped amount (§38.2 `size_i`). P6: the effective amount (size × the shaped amount of gas:
 * strength, duration, density); a neutral shape gives the size, as before.
 */
export const fartAmount = (event: Pick<SceneEvent, 'sizeScale'> & Partial<SceneEvent>): number =>
  event.presetId && event.palette ? eventAmount(event as SceneEvent) : Math.max(0, event.sizeScale);

/** The blanket's evaluated values that decide what is covered. */
export interface CoverState {
  cover: number;
  sideLiftL: number;
  sideLiftR: number;
}

/** Bed-space hips (pelvis center) of a character. */
export interface Hips {
  x: number;
  y: number;
  z: number;
}

/**
 * Bed-space z of the cover's head edge: the fold line for cover ≤ 1, the head hem slid toward the pillows past 1
 * (`coverSlide`). Everything foot-ward of it (and inside the sides) is under the blanket.
 */
export function coverEdgeZ(support: BedSupport, cover: number): number {
  if (cover > 1) return support.coverHeadZ - coverSlide(support, cover);
  return support.coverHeadZ + foldLength(support, cover);
}

/** True when hips at `hips` lie under the cover in state `s` (between the sides, past the cover edge, side closed). */
export function hipsCovered(support: BedSupport, s: CoverState, hips: Hips): boolean {
  const half = support.width / 2;
  if (Math.abs(hips.x) > half + 0.02) return false;
  const footZ = support.centerZ + support.length / 2;
  if (hips.z > footZ + 0.02) return false;
  if (hips.y > support.top + 0.45) return false;
  if (hips.z < coverEdgeZ(support, s.cover) + COVER_MARGIN) return false;
  const lift = hips.x >= 0 ? s.sideLiftL : s.sideLiftR;
  return clamp01(lift) <= OPEN_LIFT;
}

/** A fart that stays under the blanket. */
export interface TrappedFart {
  eventId: Id;
  characterId: Id;
  t: number;
  amount: number;
  /** Bed-space hips at the fart (where the gas sits and the bump inflates). */
  x: number;
  z: number;
  palette: SceneEvent['palette'];
}

export interface FartSource {
  characterId: Id;
  event: SceneEvent;
}

/**
 * The farts that are trapped: fart events whose character's hips are under the cover at the event time. `hipsAt`
 * estimates bed-space hips from the document (null: not on this bed), `coverAt` samples the blanket's evaluated values.
 */
export function trappedFarts(
  support: BedSupport, sources: readonly FartSource[], hipsAt: (characterId: Id, t: number) => Hips | null,
  coverAt: (t: number) => CoverState,
): TrappedFart[] {
  const out: TrappedFart[] = [];
  for (const { characterId, event } of sources) {
    // T1: whoopee cushion triggers under the cover are trapped like farts (`characterId` is then the cushion).
    if (event.kind !== 'fart' && event.kind !== 'prop-trigger') continue;
    const hips = hipsAt(characterId, event.t);
    if (!hips || !hipsCovered(support, coverAt(event.t), hips)) continue;
    out.push({ eventId: event.id, characterId, t: event.t, amount: fartAmount(event), x: hips.x, z: hips.z, palette: event.palette });
  }
  return out.sort((a, b) => a.t - b.t || a.eventId.localeCompare(b.eventId));
}

/** The latest release strictly before t (−Infinity when none). `releases` sorted ascending. */
export function lastReleaseBefore(releases: readonly number[], t: number): number {
  let last = -Infinity;
  for (const r of releases) {
    if (r < t) last = r;
    else break;
  }
  return last;
}

/**
 * G(t): the trapped amount at t. Farts at or after the last release before t (and at or before t) count, each decayed
 * by e^(−(t − t_i)/τ); a release at exactly t has not happened yet (G(r) is what it lets out).
 */
export function trappedAmount(farts: readonly TrappedFart[], releases: readonly number[], t: number): number {
  const from = lastReleaseBefore(releases, t);
  let g = 0;
  for (const f of farts) {
    if (f.t < from || f.t > t) continue;
    g += f.amount * Math.exp(-(t - f.t) / GAS_TAU);
  }
  return g;
}

/** Where the trapped gas sits at t (bed-space x, z weighted by each fart's current share), or null when there is none. */
export function gasCentroid(farts: readonly TrappedFart[], releases: readonly number[], t: number): { x: number; z: number } | null {
  const from = lastReleaseBefore(releases, t);
  let w = 0;
  let x = 0;
  let z = 0;
  for (const f of farts) {
    if (f.t < from || f.t > t) continue;
    const k = f.amount * Math.exp(-(t - f.t) / GAS_TAU);
    w += k;
    x += f.x * k;
    z += f.z * k;
  }
  return w > 1e-9 ? { x: x / w, z: z / w } : null;
}

/** The palette of the latest fart that counts at t (the release burst's color), or null. */
export function gasPalette(farts: readonly TrappedFart[], releases: readonly number[], t: number): SceneEvent['palette'] | null {
  const from = lastReleaseBefore(releases, t);
  let best: TrappedFart | null = null;
  for (const f of farts) if (f.t >= from && f.t <= t) best = f;
  return best?.palette ?? null;
}

/** True when a fart event's own cloud is trapped (confined below the blanket until its particles die). */
export function isTrapped(farts: readonly TrappedFart[], eventId: Id): boolean {
  return farts.some((f) => f.eventId === eventId);
}

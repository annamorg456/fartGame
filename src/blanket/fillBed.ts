// "Fill the bed" (SPEC §38.1, BL3): 2–4 characters side by side under one blanket. Slots are spaced by body width
// across the mattress (back-lying bodies take their shoulder width, side-lying ones less), poses alternate back / side,
// and every character gets its own clip offset so the loops never breathe in sync. Each slot becomes an attachment
// to the bed's lie anchor of its half (placement offset = the slot point in the anchor's frame). Couch throws seat the
// characters on the couch's seat anchors instead. Pure: the app turns the slots into one undo step.
import { hash01 } from '../particles/hash.ts';
import type { BedSupport } from './model.ts';

type Id = string;
type Vec3 = [number, number, number];

export const FILL_MIN = 2;
export const FILL_MAX = 4;
/** Side-lying bodies take this share of their shoulder width across the bed. */
const SIDE_WIDTH = 0.72;
/** Clearance kept from each mattress side (m). */
const SIDE_MARGIN = 0.04;
/** Side-lying bodies reach forward (bent knees): their hip point sits this far behind the slot center (m). */
const SIDE_BACK = 0.1;

export type FillPose = 'lay-back' | 'lay-side' | 'sit';

export interface FillBody {
  id: Id;
  /** Shoulder width (m), from the body proxy. */
  width: number;
}

/** An anchor frame in bed space (position and yaw, as in the manifest, family overrides applied). */
export interface AnchorFrame {
  id: string;
  position: Vec3;
  rotationYDeg: number;
}

export interface FillSlot {
  characterId: Id;
  /** Bed-space x of the body's center line. */
  x: number;
  anchor: string;
  pose: FillPose;
  clipId: string;
  /** Placement offset in the anchor's attach frame (x = left, y = up, z = forward). */
  offset: Vec3;
  /** Clip-local start (s): desyncs the loops. */
  poseOffset: number;
}

/** Default under-the-covers loops per pose (the clip library ids, BL3). */
export const FILL_CLIPS: Readonly<Record<'lay-back' | 'lay-side', readonly string[]>> = {
  'lay-back': ['clip.cov_sleep_fidget', 'clip.cov_snore'],
  'lay-side': ['clip.cov_side_sleep'],
};

/** Assumed loop length when desyncing (s); the app passes the real one when it knows it. */
const LOOP_GUESS = 6;

const round = (v: number, k = 1000): number => Math.round(v * k) / k;

/** The anchor-frame offset that puts the attach point at bed-space (x, z) instead of the anchor's own point. */
export function frameOffset(anchor: AnchorFrame, x: number, z: number): Vec3 {
  const dx = x - anchor.position[0];
  const dz = z - anchor.position[2];
  const th = (anchor.rotationYDeg * Math.PI) / 180;
  // Frame left = (cos θ, 0, −sin θ), forward = (sin θ, 0, cos θ) in bed space.
  const left = dx * Math.cos(th) - dz * Math.sin(th);
  const forward = dx * Math.sin(th) + dz * Math.cos(th);
  return [round(left), 0, round(forward)];
}

/** Slot widths across the bed (side-lying bodies are narrower). */
export const slotWidth = (body: FillBody, pose: FillPose): number => Math.max(0.2, body.width) * (pose === 'lay-side' ? SIDE_WIDTH : 1);

/**
 * Centers of `widths` laid side by side across `usable` meters, centered on 0: evenly spread gaps when they fit, else
 * squeezed proportionally (bodies then touch; pair clips are authored not to overlap).
 */
export function spreadCenters(widths: readonly number[], usable: number): number[] {
  const total = widths.reduce((s, w) => s + w, 0);
  const n = widths.length;
  if (n === 0) return [];
  const out: number[] = [];
  if (total <= usable) {
    const gap = (usable - total) / n;
    let x = -usable / 2 + gap / 2;
    for (const w of widths) {
      out.push(x + w / 2);
      x += w + gap;
    }
  } else {
    const k = usable / total;
    let x = -usable / 2;
    for (const w of widths) {
      out.push(x + (w * k) / 2);
      x += w * k;
    }
  }
  return out.map((v) => round(v));
}

/**
 * Slots for 2–4 bodies on a bed (extra bodies are ignored). `lie` maps a pose family and a bed half (+X = 'l') to the
 * bed's lie anchor frame (the family override applied); `loopLength` gives a clip's length for the desync.
 */
export function fillBedSlots(support: BedSupport, bodies: readonly FillBody[], o: {
  seed: number; lie: (pose: 'lay-back' | 'lay-side', half: 'l' | 'r') => AnchorFrame | null; loopLength?: (clipId: string) => number | null;
}): FillSlot[] {
  const list = bodies.slice(0, FILL_MAX);
  const poses: Array<'lay-back' | 'lay-side'> = list.map((_, i) => (i % 2 === 0 ? 'lay-back' : 'lay-side'));
  const widths = list.map((b, i) => slotWidth(b, poses[i]!));
  // Left to right as seen lying in bed: the first body takes the +X (left) edge.
  const centers = spreadCenters(widths, support.width - 2 * SIDE_MARGIN).map((x) => -x);
  const out: FillSlot[] = [];
  list.forEach((body, i) => {
    const pose = poses[i]!;
    const x = centers[i]!;
    const anchor = o.lie(pose, x >= 0 ? 'l' : 'r');
    if (!anchor) return;
    const clips = FILL_CLIPS[pose];
    const clipId = clips[Math.floor(hash01(o.seed, i, 1) * clips.length) % clips.length]!;
    const length = o.loopLength?.(clipId) ?? LOOP_GUESS;
    // Side-lying: the hip point moves back against the facing so the body (knees in front) is centered on the slot.
    const back = pose === 'lay-side' ? -Math.sin((anchor.rotationYDeg * Math.PI) / 180) * SIDE_BACK : 0;
    out.push({
      characterId: body.id, x, anchor: anchor.id, pose, clipId,
      offset: frameOffset(anchor, x + back, anchor.position[2]),
      poseOffset: round(hash01(o.seed, i, 2) * Math.max(0, length), 100),
    });
  });
  return out;
}

/**
 * Couch throw: the characters sit side by side on the couch's seat anchors (spread between the outermost seats, each
 * attached to its nearest seat with a sideways offset).
 */
export function fillCouchSlots(seats: readonly AnchorFrame[], bodies: readonly FillBody[], o: { seed: number; clipId: string; loopLength?: number | null }): FillSlot[] {
  if (seats.length === 0) return [];
  const list = bodies.slice(0, FILL_MAX);
  const xs = seats.map((s) => s.position[0]);
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const n = list.length;
  const out: FillSlot[] = [];
  list.forEach((body, i) => {
    // Evenly between the outer seats (one body: the middle).
    const x = round(n === 1 ? (lo + hi) / 2 : hi - ((hi - lo) * i) / (n - 1));
    const seat = [...seats].sort((a, b) => Math.abs(a.position[0] - x) - Math.abs(b.position[0] - x))[0]!;
    out.push({
      characterId: body.id, x, anchor: seat.id, pose: 'sit', clipId: o.clipId,
      offset: frameOffset(seat, x, seat.position[2]),
      poseOffset: round(hash01(o.seed, i, 2) * Math.max(0, o.loopLength ?? LOOP_GUESS), 100),
    });
  });
  return out;
}

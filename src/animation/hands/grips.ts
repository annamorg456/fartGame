// Fitted grips (SPEC §43.2, QR2): held props close the hand around their own shape instead of one generic grip:
// a cup (fingers wrapped, thumb opposite), a phone (fingers behind it, the thumb on the screen), a spray can (the index
// on the nozzle, the rest wrapped around the can), a pillow (a wide soft squeeze) and a book (a flat pinch), and the
// gas mask's hose end (a cup-like wrap). Follow-up #45 (SPEC §49.3): a pinch (thumb and index pads together, the rest
// tucked) for the lipstick and the makeup brush. Each grip is a hand shape (fingers.ts). Pure.
import type { HandPropKind } from '../attach/props.ts';
import type { PrankKind } from '../../interaction/pranks/model.ts';
import { type FingerShape, type HandShape, POSE_SHAPES } from './fingers.ts';

export const GRIP_KINDS = ['cup', 'phone', 'spraycan', 'pillow', 'book', 'hose', 'pinch'] as const;
export type GripKind = (typeof GRIP_KINDS)[number];

const f = (a: number, b: number, c: number, spread = 0): FingerShape => ({ curl: [a, b, c], spread });

export const GRIP_SHAPES: Record<GripKind, HandShape> = {
  // About 8 cm across: the fingers wrap two thirds round, the thumb crosses the far side.
  cup: { thumb: f(26, 20, 14, 4), index: f(34, 40, 26, 1), middle: f(38, 42, 28), ring: f(42, 44, 28, -1), pinky: f(46, 48, 30, -3) },
  // Flat slab held upright: fingers bent behind it, the thumb lies along the screen.
  phone: { thumb: f(14, 6, 4, 6), index: f(30, 42, 24), middle: f(34, 46, 26), ring: f(38, 50, 28, -1), pinky: f(44, 54, 30, -3) },
  // A 5 cm can: the index rests on the nozzle cap, the other fingers wrap around the body.
  spraycan: { thumb: f(30, 26, 18), index: f(22, 30, 22, 2), middle: f(52, 62, 40), ring: f(56, 64, 42, -1), pinky: f(60, 66, 44, -2) },
  // A soft pillow squeezed by its edge: wide, shallow curl.
  pillow: { thumb: f(14, 16, 10, 8), index: f(24, 28, 18, 5), middle: f(26, 30, 20, 1), ring: f(28, 32, 22, -3), pinky: f(30, 34, 22, -7) },
  // A book by its spine edge: a flat pinch between the thumb and the straight-ish fingers.
  book: { thumb: f(18, 10, 6, 2), index: f(18, 22, 14), middle: f(20, 24, 15), ring: f(22, 26, 16, -1), pinky: f(26, 28, 17, -3) },
  // The hose connector (about 4 cm): a firm wrap.
  hose: { thumb: f(30, 28, 20), index: f(46, 56, 36), middle: f(50, 58, 38), ring: f(54, 60, 40, -1), pinky: f(58, 62, 42, -2) },
  // Follow-up #45: a slim stick (1-2 cm) between the thumb pad and the index's side, the middle under it, the rest tucked.
  pinch: { thumb: f(24, 22, 16, 10), index: f(30, 38, 26, 2), middle: f(40, 46, 30), ring: f(58, 66, 44, -1), pinky: f(62, 70, 46, -3) },
};

/**
 * Follow-up #65 ("the hand when pinching the nose is not realistic"): a nose held shut between the thumb pad and the
 * index pad (about 2.5 cm apart round the nostrils), the other fingers curled under (bodyRest.ts, a keyed rest on a nose).
 */
export const NOSE_PINCH: HandShape = { thumb: f(32, 34, 24, 16), index: f(44, 54, 34, 4), middle: f(58, 66, 42), ring: f(64, 72, 46, -1), pinky: f(68, 76, 48, -3) };

/** The grip a hand prop (phone, book) or a held prank prop (spray can, air freshener, hose end) gets; null for none. */
export function gripFor(held: { prop?: HandPropKind | undefined; prank?: PrankKind | undefined }): GripKind | null {
  if (held.prop === 'phone') return 'phone';
  if (held.prop === 'book') return 'book';
  if (held.prop === 'lipstick' || held.prop === 'brush' || held.prop === 'pendulum' || held.prop === 'sock' || held.prop === 'tshirt' || held.prop === 'boxers') return 'pinch';
  switch (held.prank) {
    case 'spraycan':
    case 'freshener':
      return 'spraycan';
    case 'hoseend':
      return 'hose';
    default:
      return null;
  }
}

/** The shape of a grip (unknown kinds: the library's small grip). */
export function gripShape(kind: GripKind | null): HandShape {
  return kind ? GRIP_SHAPES[kind] : POSE_SHAPES['small-grip'];
}

// Where the tutorial's coach card and arrows go on screen (docs/work/W2-tutorial.md: "the overlay readable, never
// covering what it points at, never over the dialog box or the bar"). Pure geometry in CSS px, no React, no DOM.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

export type ArrowDir = 'up' | 'down' | 'left' | 'right';

/** An arrow whose tip is at x, y, pointing `dir`. */
export interface Arrow {
  x: number;
  y: number;
  dir: ArrowDir;
}

/** The arrow's length (px) and its gap from what it points at. */
export const ARROW = 34;
const GAP = 12;
/** Where the coach starts from the top (under the clock and the Skip button). */
export const COACH_TOP = 150;
const MARGIN = 20;

export const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m });

/** The area two rects share (0 when apart). */
export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The spots the coach card may take, in order of preference. */
export function coachSpots(view: Size, size: Size): Array<{ x: number; y: number }> {
  const left = MARGIN;
  const right = view.w - size.w - MARGIN;
  const mid = (view.w - size.w) / 2;
  return [
    { x: left, y: COACH_TOP },
    { x: left, y: Math.max(COACH_TOP, (view.h - size.h) / 2) },
    { x: right, y: Math.max(COACH_TOP, view.h * 0.42) },
    { x: mid, y: 70 },
    { x: mid, y: Math.max(70, view.h * 0.28) },
    { x: left, y: Math.max(70, view.h - size.h - 70) },
    { x: right, y: 70 },
  ];
}

/**
 * The coach card's spot: the first that stays inside the view and clear of every rect in `keepClear` (its target, the
 * dialog box, the bar, the fridge, the HUD panels...); when none is clear, the one that covers the least.
 */
export function placeCoach(view: Size, size: Size, keepClear: readonly Rect[]): { x: number; y: number } {
  let best = { x: MARGIN, y: COACH_TOP };
  let bestScore = Infinity;
  for (const spot of coachSpots(view, size)) {
    const r = { x: spot.x, y: spot.y, w: size.w, h: size.h };
    const outside = Math.max(0, -r.x) + Math.max(0, -r.y) + Math.max(0, r.x + r.w - view.w) + Math.max(0, r.y + r.h - view.h);
    const score = keepClear.reduce((s, k) => s + overlap(r, k), 0) + outside * 1e4;
    if (score === 0) return spot;
    if (score < bestScore) {
      bestScore = score;
      best = spot;
    }
  }
  return best;
}

/** The arrow beside a part of the screen, pointing at it: from above when it is low on the screen, else from the middle's side. */
export function arrowFor(t: Rect, view: Size): Arrow {
  const cx = t.x + t.w / 2;
  const cy = t.y + t.h / 2;
  if (cy > view.h * 0.6) return { x: cx, y: t.y - GAP, dir: 'down' };
  if (cx > view.w / 2) return { x: t.x - GAP, y: cy, dir: 'right' };
  return { x: t.x + t.w + GAP, y: cy, dir: 'left' };
}

/** The box an arrow takes (its tip at x, y, its tail ARROW px back). */
export function arrowRect(a: Arrow): Rect {
  const half = ARROW / 2 + 4;
  switch (a.dir) {
    case 'down':
      return { x: a.x - half, y: a.y - ARROW, w: half * 2, h: ARROW };
    case 'up':
      return { x: a.x - half, y: a.y, w: half * 2, h: ARROW };
    case 'right':
      return { x: a.x - ARROW, y: a.y - half, w: ARROW, h: half * 2 };
    default:
      return { x: a.x, y: a.y - half, w: ARROW, h: half * 2 };
  }
}

/** The box a world arrow takes over its point (the label and the arrow above the tip). */
export function pointRect(p: { x: number; y: number }): Rect {
  return { x: p.x - 60, y: p.y - 92, w: 120, h: 100 };
}

/** A point off screen (or behind the camera, already mirrored): where its edge arrow sits, and the arrow's angle (rad). */
export function edgeArrow(p: { x: number; y: number }, view: Size, inset = 56): { x: number; y: number; angle: number } {
  const cx = view.w / 2;
  const cy = view.h / 2;
  let dx = p.x - cx;
  let dy = p.y - cy;
  if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
  const tx = Math.abs(dx) > 1e-3 ? (cx - inset) / Math.abs(dx) : Infinity;
  const ty = Math.abs(dy) > 1e-3 ? (cy - inset) / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  dx *= t;
  dy *= t;
  return { x: cx + dx, y: cy + dy, angle: Math.atan2(dy, dx) };
}

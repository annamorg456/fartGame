// Anime edge lines (ANIME5, SPEC §46.5): the second outline method, a post pass that draws lines where the depth
// buffer has a step (a silhouette, an object in front of a wall) or a crease (a room corner, the edge of a table). Both
// come from the linear depth alone: along a pair of opposite neighbours at the line's radius, the reciprocal depth
// w = 1/z of a plane changes linearly on screen, so its second difference is zero on every plane, however grazing
// (floors far away draw no false lines). A step leaves a large residual on its near side (the line sits inside the
// nearer object, like a hull's sits outside it); a crease a smaller one that, divided by the radius and the pixel's
// angular size, measures the change of the surface slope (Δ tan θ), independent of the resolution and the thickness.
// Scope: "Room only" draws lines only where the room shell or a room-owned prop is the visible surface (a stencil bit
// those write in the anime frame, `STENCIL_ROOM` in rooms/roomRuntime.ts), "Everything" everywhere; the method Edges
// (no hulls) always draws everywhere, Hull draws no edge lines. Pure: this module is the shader's mirror for tests.
import type { AnimeSettings } from './anime/settings.ts';
import { outlinePixels } from './outline.ts';
import type { StyleRole } from './registry.ts';

/** Where edge lines draw ('off': the method draws hulls only). */
export type EdgeScope = 'off' | 'room' | 'all';

/** Pure: the edge scope a project's outline settings resolve to (Edges alone outlines everything; Hull none). */
export function resolveEdgeScope(outline: Pick<AnimeSettings['outline'], 'method' | 'edges'>): EdgeScope {
  if (outline.method === 'hull') return 'off';
  if (outline.method === 'edges') return 'all';
  return outline.edges.scope;
}

/** Roles whose anime materials write the room stencil bit (the room shell and room-owned props). */
const ROOM_SCOPE_ROLES: ReadonlySet<StyleRole> = new Set<StyleRole>(['room', 'furniture']);

/** Pure: true when a styled mesh of `role` marks its pixels as room (every other styled mesh clears the mark). */
export const writesRoomStencil = (role: StyleRole): boolean => ROOM_SCOPE_ROLES.has(role);

/** Base step threshold: the relative depth jump (Δz / z) a sensitivity of 1 needs for a line. */
export const EDGE_DEPTH_BASE = 0.03;
/** Base crease threshold: the change of the surface slope (Δ tan θ) a sensitivity of 1 needs for a line. */
export const EDGE_NORMAL_BASE = 0.6;
/**
 * The steepest surface (tan θ to the view ray) the crease test trusts: a one-sided change of the reciprocal depth over
 * the radius beyond radius × pixel angle × this is a small step or a grazing surface, not a fold (a step below the
 * depth threshold must not come back as a crease line).
 */
export const EDGE_CREASE_TAN_MAX = 4;
/** The smoothstep band above a threshold (the line fades in from threshold to threshold × this). */
export const EDGE_SOFT_BAND = 1.5;
/** A sensitivity at or below this draws no lines of its kind. */
const OFF = 1e-3;

export interface EdgeThresholds {
  /** Relative depth jump for a step line (Infinity = none). */
  depth: number;
  /** Slope change for a crease line (Infinity = none). */
  normal: number;
}

/** Pure: the thresholds of the sensitivity sliders (0–4; higher = more lines; 0 = none of that kind). */
export function edgeThresholds(depthSensitivity: number, normalSensitivity: number): EdgeThresholds {
  const t = (base: number, s: number): number => (Number.isFinite(s) && s > OFF ? base / s : Infinity);
  return { depth: t(EDGE_DEPTH_BASE, depthSensitivity), normal: t(EDGE_NORMAL_BASE, normalSensitivity) };
}

/**
 * Pure: the kernel's sample radius in whole buffer pixels (at least 1) for a thickness given at 1080p. Whole texels
 * keep each neighbour pair symmetric under nearest sampling (an uneven pair would leave a residual on every slanted
 * plane: stripes); thinner lines fade instead (edgeOpacity).
 */
export function edgeRadius(thicknessPx: number, bufferHeight: number): number {
  return Math.max(1, Math.round(outlinePixels(Math.max(0, thicknessPx), bufferHeight)));
}

/** Pure: the line opacity of a thickness given at 1080p: lines thinner than one buffer pixel fade (0 = no lines). */
export function edgeOpacity(thicknessPx: number, bufferHeight: number): number {
  const px = outlinePixels(Math.max(0, thicknessPx), bufferHeight);
  return Number.isFinite(px) ? Math.min(1, Math.max(0, px)) : 0;
}

/** Pure: the edge target's size for a drawing buffer and the profile's `animeEdgeScale` (at least 1×1). */
export function edgeTargetSize(width: number, height: number, scale: number): [number, number] {
  const s = Number.isFinite(scale) && scale > 0 ? Math.min(1, scale) : 1;
  return [Math.max(1, Math.round(width * s)), Math.max(1, Math.round(height * s))];
}

/**
 * Pure: the angular size of one buffer pixel (tan units at unit depth) of a perspective projection whose P[1][1] is
 * `projYY` (1 / tan(fov / 2)), for a buffer `height` pixels tall.
 */
export function pixelAngle(projYY: number, height: number): number {
  return projYY > 0 && height > 0 ? 2 / (projYY * height) : 0;
}

const smoothstep = (a: number, b: number, x: number): number => {
  if (!Number.isFinite(a)) return 0;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Pure mirror of one neighbour pair of the edge kernel (animeEdges.ts): linear view depths of the centre and of the
 * two opposite neighbours at the line radius. Returns the line strength (0–1).
 */
export function pairEdge(zc: number, za: number, zb: number, thresholds: EdgeThresholds, radiusPx: number, angle: number): number {
  if (!(zc > 0 && za > 0 && zb > 0)) return 0;
  const wc = 1 / zc;
  const wa = 1 / za;
  const wb = 1 / zb;
  const res = (wa + wb - 2 * wc) / wc;
  const step = smoothstep(thresholds.depth, thresholds.depth * EDGE_SOFT_BAND, -res);
  // A crease only on a surface continuous at the pixel scale: a neighbour across a step (either side) is not a crease.
  const jump = Math.max(Math.abs(wc - wa), Math.abs(wc - wb)) / wc;
  const continuous = jump < Math.min(thresholds.depth * 0.5, radiusPx * angle * EDGE_CREASE_TAN_MAX);
  const kappa = continuous && radiusPx * angle > 0 ? Math.abs(res) / (radiusPx * angle) : 0;
  const crease = smoothstep(thresholds.normal, thresholds.normal * EDGE_SOFT_BAND, kappa);
  return Math.max(step, crease);
}

/**
 * Pure mirror of the whole kernel: the centre depth and the depths of the opposite neighbour pairs (4 pairs in the
 * editor, 8 in renders). The strongest pair wins.
 */
export function edgeStrength(zc: number, pairs: ReadonlyArray<readonly [number, number]>, thresholds: EdgeThresholds,
  radiusPx: number, angle: number): number {
  let out = 0;
  for (const [za, zb] of pairs) out = Math.max(out, pairEdge(zc, za, zb, thresholds, radiusPx, angle));
  return out;
}

/** The kernel's sample directions (unit vectors in pixels): 4 pairs ('depth' normals), 8 pairs ('buffer'). */
export function edgeDirections(fine: boolean): Array<[number, number]> {
  const n = fine ? 8 : 4;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * i) / n;
    out.push([Math.round(Math.cos(a) * 1e6) / 1e6, Math.round(Math.sin(a) * 1e6) / 1e6]);
  }
  return out;
}

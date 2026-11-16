// Gas palettes (SPEC §22.1): color stops over normalized age (linear RGB) plus the opacity curve. Green: toxic green →
// pale yellow-green → transparent. Brown: dark brown → light beige → transparent. Mix: each particle picks one of
// the two (seeded). Particles are unlit: a per-lighting-preset tint keeps them from glowing at Night.
import type { PaletteId, Vec3 } from './params.ts';

export interface Palette {
  /** Three stops at ages 0, MID_STOP and 1. */
  stops: readonly [Vec3, Vec3, Vec3];
}

export const MID_STOP = 0.5;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function hexToLinear(hex: string): Vec3 {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

export const GREEN: Palette = { stops: [hexToLinear('#5daa1f'), hexToLinear('#bcd97a'), hexToLinear('#e3ecc2')] };
export const BROWN: Palette = { stops: [hexToLinear('#4a2c16'), hexToLinear('#a8865e'), hexToLinear('#dccbb0')] };
/** P4 air freshener: white → light blue → transparent. */
export const FRESH: Palette = { stops: [hexToLinear('#f4fbff'), hexToLinear('#b9e2fb'), hexToLinear('#e6f5ff')] };

/** The two palettes a particle can pick from: Green and Brown use one, Mix both. */
export function palettePair(id: PaletteId): readonly [Palette, Palette] {
  if (id === 'green') return [GREEN, GREEN];
  if (id === 'brown') return [BROWN, BROWN];
  if (id === 'fresh') return [FRESH, FRESH];
  return [GREEN, BROWN];
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** P6 (§22.6): a custom start → end color pair as a palette (the middle stop halfway, in linear RGB). */
export function customPalette(start: string, end: string): Palette {
  const a = hexToLinear(start);
  const c = hexToLinear(end);
  return { stops: [a, [lerp(a[0], c[0], 0.5), lerp(a[1], c[1], 0.5), lerp(a[2], c[2], 0.5)], c] };
}

/** The palettes of a spec: its custom colors (P6) when set, else its palette's pair. */
export function specPalettePair(spec: { params: { palette: PaletteId }; colors?: readonly [string, string] }): readonly [Palette, Palette] {
  if (!spec.colors) return palettePair(spec.params.palette);
  const custom = customPalette(spec.colors[0], spec.colors[1]);
  return [custom, custom];
}

/** The palette color at normalized age u (0–1). */
export function paletteColor(palette: Palette, u: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const x = Math.min(1, Math.max(0, u));
  const [a, b, c] = palette.stops;
  const lo = x < MID_STOP ? a : b;
  const hi = x < MID_STOP ? b : c;
  const f = x < MID_STOP ? x / MID_STOP : (x - MID_STOP) / (1 - MID_STOP);
  out[0] = lerp(lo[0], hi[0], f);
  out[1] = lerp(lo[1], hi[1], f);
  out[2] = lerp(lo[2], hi[2], f);
  return out;
}

export const smoothstep = (e0: number, e1: number, x: number): number => {
  if (e1 <= e0) return x < e0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Opacity over normalized age: a smooth fade in over `fadeIn`, a fade out over the last `fadeOut`, scaled by `peak`. */
export function opacityAt(u: number, peak: number, fadeIn: number, fadeOut: number): number {
  if (u < 0 || u > 1) return 0;
  const fin = fadeIn > 0 ? smoothstep(0, fadeIn, u) : 1;
  const fout = fadeOut > 0 ? 1 - smoothstep(1 - fadeOut, 1, u) : 1;
  return peak * fin * fout;
}

/** Size over normalized age: eases out from start to end (gas expands fast, then slows). */
export function sizeAt(u: number, start: number, end: number): number {
  const x = Math.min(1, Math.max(0, u));
  return start + (end - start) * (1 - (1 - x) * (1 - x));
}

/**
 * Follow-up #42: effects are self-lit. A fart cloud is an effect, not an object in the room: it looks the same in
 * every lighting preset, at any scene intensity and in the dark (a night tint used to turn it nearly black). The
 * preset exposure (EV) is divided out so the tone-mapped cloud is the palette itself; the fart's Intensity slider
 * (shape.ts) scales it.
 */
export function particleTint(exposureEV: number): Vec3 {
  const k = 2 ** -exposureEV;
  return [k, k, k];
}

/** T3 (§36): the range of a fart event's glow (0 = none; an HDR boost on top of the self-lit palette). */
export const GLOW_RANGE: readonly [number, number] = [0, 8];

/**
 * The tint of a glowing event (T3): each channel at least `glow` (an HDR multiplier on the palette, so the cloud keeps
 * its own color and bloom picks it up), bounded by GLOW_RANGE. No glow returns the tint unchanged.
 */
export function glowTint(tint: Vec3, glow: number | undefined): Vec3 {
  if (!glow || !Number.isFinite(glow) || glow <= 0) return tint;
  const g = Math.min(GLOW_RANGE[1], glow);
  return [Math.max(tint[0], g), Math.max(tint[1], g), Math.max(tint[2], g)];
}

/** A fog color for a palette (paler than the gas: fog is mostly the room's air tinted). */
export function fogColor(id: PaletteId): Vec3 {
  const [a, b] = palettePair(id);
  const mid: Vec3 = [(a.stops[1][0] + b.stops[1][0]) / 2, (a.stops[1][1] + b.stops[1][1]) / 2, (a.stops[1][2] + b.stops[1][2]) / 2];
  const grey = 0.55;
  return [lerp(grey, mid[0], 0.6), lerp(grey, mid[1], 0.6), lerp(grey, mid[2], 0.6)];
}

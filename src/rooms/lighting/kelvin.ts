// Color temperature → linear RGB light color (SPEC §34.2): Tanner Helland's fitted blackbody curve (sRGB),
// converted to linear and normalized so the brightest channel is 1 (intensity stays in the light's units).

export type Rgb = [number, number, number];

export const MIN_KELVIN = 1000;
export const MAX_KELVIN = 15000;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** sRGB (0..1) color of a blackbody at `kelvin`. */
export function kelvinToSrgb(kelvin: number): Rgb {
  const t = Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [clamp01(r / 255), clamp01(g / 255), clamp01(b / 255)];
}

/** Linear RGB light color, brightest channel = 1. */
export function kelvinToLinear(kelvin: number): Rgb {
  const lin = kelvinToSrgb(kelvin).map(srgbToLinear) as Rgb;
  const max = Math.max(...lin, 1e-6);
  return [lin[0] / max, lin[1] / max, lin[2] / max];
}

export function shiftKelvin(kelvin: number, shift: number): number {
  return Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, kelvin + shift));
}

/** SPEC §34.2: the six Kelvin presets of light objects (plus a custom Kelvin or RGB color). */
export const KELVIN_PRESETS = [
  { id: 'candle', label: 'Candle', kelvin: 1800 },
  { id: 'tungsten', label: 'Tungsten', kelvin: 2700 },
  { id: 'warm', label: 'Warm', kelvin: 3000 },
  { id: 'neutral', label: 'Neutral', kelvin: 4000 },
  { id: 'daylight', label: 'Daylight', kelvin: 5600 },
  { id: 'overcast', label: 'Overcast', kelvin: 6500 },
] as const;

/** The preset a Kelvin value matches (within 1 K), or null for a custom value. */
export function kelvinPreset(kelvin: number): (typeof KELVIN_PRESETS)[number] | null {
  return KELVIN_PRESETS.find((p) => Math.abs(p.kelvin - kelvin) < 1) ?? null;
}

/** sRGB hex (#rrggbb) → linear RGB. */
export function hexToLinear(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  const c = Number.isFinite(n) ? n : 0xffffff;
  return [srgbToLinear(((c >> 16) & 255) / 255), srgbToLinear(((c >> 8) & 255) / 255), srgbToLinear((c & 255) / 255)];
}

/** sRGB hex of a Kelvin color (for swatches and the lamp glow). */
export function kelvinToHex(kelvin: number): string {
  const [r, g, b] = kelvinToSrgb(kelvin).map((v) => Math.round(v * 255));
  return `#${(((r ?? 0) << 16) | ((g ?? 0) << 8) | (b ?? 0)).toString(16).padStart(6, '0')}`;
}

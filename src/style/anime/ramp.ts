// The toon ramp (ANIME2, SPEC §46.3): 2, 3 or 4 bands with thresholds, values and an edge softness, encoded as 256×1
// texels the toon shader looks up with saturate(N·L) · shadow. Changing the ramp rewrites the texture, never the
// shader (D4: no recompiles while tuning). Pure, React-free.

export const RAMP_SIZE = 256;
/** Half-width of a band edge at softness 1, in N·L (softness 0 = a hard step). */
export const RAMP_MAX_HALF_WIDTH = 0.08;

export interface RampSpec {
  bands: 2 | 3 | 4;
  thresholds: readonly number[];
  values: readonly number[];
  edgeSoftness: number;
}

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Pure: thresholds (bands − 1, ascending, inside 0–1) and values (bands, 0–1), missing entries filled evenly. */
export function normalizeRamp(spec: RampSpec): { thresholds: number[]; values: number[] } {
  const n = spec.bands;
  const thresholds: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const fallback = (i + 1) / n;
    const t = clamp01(spec.thresholds[i] ?? fallback);
    thresholds.push(Math.max(t, thresholds[i - 1] ?? 0));
  }
  const values: number[] = [];
  for (let i = 0; i < n; i++) values.push(clamp01(spec.values[i] ?? i / (n - 1)));
  return { thresholds, values };
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e1 <= e0) return x < e0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Pure: the ramp's value at x (0–1). */
export function rampValue(spec: RampSpec, x: number): number {
  const { thresholds, values } = normalizeRamp(spec);
  const h = clamp01(spec.edgeSoftness) * RAMP_MAX_HALF_WIDTH;
  let v = values[0] ?? 0;
  for (let k = 0; k < thresholds.length; k++) {
    const t = thresholds[k]!;
    const w = h > 0 ? smoothstep(t - h, t + h, x) : x < t ? 0 : 1;
    v += ((values[k + 1] ?? v) - v) * w;
  }
  return v;
}

/** Pure: RGBA8 texels of the ramp (value in R, G and B; alpha 255), sampled at texel centres. */
export function rampTexels(spec: RampSpec, size = RAMP_SIZE): Uint8Array {
  const out = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const v = Math.round(rampValue(spec, (i + 0.5) / size) * 255);
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Pure: a signature of the ramp (the texture is rewritten only when it changes). */
export function rampKey(spec: RampSpec): string {
  const { thresholds, values } = normalizeRamp(spec);
  return `${spec.bands}|${thresholds.join(',')}|${values.join(',')}|${clamp01(spec.edgeSoftness)}`;
}

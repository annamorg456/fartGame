// Speed and pitch for imported sounds (SPEC §24.2, SND1): tape-style resampling (speed and pitch move together) and a
// WSOLA time stretch (speed without the pitch). Plain JS on Float32Arrays, deterministic, testable in Node.

/** Resamples by `factor` (> 1: faster and higher, shorter). Output length = round(length / factor). Cubic Hermite. */
export function resample(input: Float32Array, factor: number): Float32Array {
  if (!(factor > 0) || Math.abs(factor - 1) < 1e-9) return input.slice();
  const n = Math.max(1, Math.round(input.length / factor));
  const out = new Float32Array(n);
  const at = (i: number): number => input[Math.min(input.length - 1, Math.max(0, i))] ?? 0;
  for (let i = 0; i < n; i++) {
    const x = i * factor;
    const i0 = Math.floor(x);
    const f = x - i0;
    const y0 = at(i0 - 1);
    const y1 = at(i0);
    const y2 = at(i0 + 1);
    const y3 = at(i0 + 2);
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    out[i] = ((c3 * f + c2) * f + c1) * f + y1;
  }
  return out;
}

/**
 * WSOLA time stretch: output length = round(length × stretch) (> 1 longer/slower) at the same pitch. 40 ms Hann frames
 * at 50 % overlap; each frame is taken from within ±10 ms of its nominal place where it best continues the previous one
 * (cross-correlation on a decimated overlap, so it stays fast).
 */
export function wsola(input: Float32Array, stretch: number, sampleRate: number): Float32Array {
  const outLength = Math.max(1, Math.round(input.length * stretch));
  if (!(stretch > 0) || Math.abs(stretch - 1) < 1e-9) return input.slice();
  const frame = Math.max(64, Math.round(0.04 * sampleRate) & ~1);
  const hs = frame / 2;
  const ha = hs / stretch;
  const tolerance = Math.round(0.01 * sampleRate);
  const win = new Float32Array(frame);
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame);
  const out = new Float32Array(outLength + frame);
  const norm = new Float32Array(outLength + frame);
  const at = (i: number): number => (i >= 0 && i < input.length ? input[i]! : 0);
  let prev = 0;
  for (let k = 0; k * hs < outLength; k++) {
    const nominal = Math.round(k * ha);
    let pos = nominal;
    if (k > 0) {
      // The natural continuation of the previous frame starts at prev + hs; find the candidate that matches it best.
      const target = prev + hs;
      let best = -Infinity;
      for (let d = -tolerance; d <= tolerance; d += 2) {
        const cand = nominal + d;
        let sum = 0;
        for (let i = 0; i < hs; i += 4) sum += at(target + i) * at(cand + i);
        if (sum > best) {
          best = sum;
          pos = cand;
        }
      }
    }
    const o = k * hs;
    for (let i = 0; i < frame; i++) {
      out[o + i] = out[o + i]! + at(pos + i) * win[i]!;
      norm[o + i] = norm[o + i]! + win[i]!;
    }
    prev = pos;
  }
  const result = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) result[i] = norm[i]! > 1e-3 ? out[i]! / norm[i]! : out[i]!;
  return result;
}

/**
 * Speed and pitch together: `speed` (0.5–2×) shortens or lengthens; `keepPitch` false = tape style (pitch follows);
 * `semitones` shifts the pitch on top. Output length = round(length / speed).
 */
export function speedAndPitch(input: Float32Array, o: { speed: number; keepPitch: boolean; semitones: number; sampleRate: number }): Float32Array {
  const target = Math.max(1, Math.round(input.length / o.speed));
  const rate = (o.keepPitch ? 1 : o.speed) * Math.pow(2, o.semitones / 12);
  const resampled = resample(input, rate);
  if (resampled.length === target) return resampled;
  const stretched = wsola(resampled, target / resampled.length, o.sampleRate);
  if (stretched.length === target) return stretched;
  const fixed = new Float32Array(target);
  fixed.set(stretched.subarray(0, target));
  return fixed;
}

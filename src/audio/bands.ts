// Voice band energies (QR5, SPEC §43.5): lip sync v2 reads the spectrum, not just the loudness. Like the V1 envelope,
// they are computed once when a voice line is added (mono mix, one 21 ms Hann-windowed FFT frame per 10 ms window,
// centred on it) and stored with the project (`assets/voice/<hash>.bands`, little-endian Float32, 4 values per frame:
// the RMS amplitude in each band). The bands follow the formants: low (80–400 Hz: F1 of closed vowels, nasal hum),
// mid (400–1100 Hz: F1 of open vowels, F2 of rounded ones), high-mid (1100–2800 Hz: F2 of spread vowels) and high
// (2800–8000 Hz: sibilants and bursts). Pure.
import { ENVELOPE_RATE } from './envelope.ts';

export const BAND_EDGES: ReadonlyArray<readonly [number, number]> = [[80, 400], [400, 1100], [1100, 2800], [2800, 8000]];
export const BAND_COUNT = BAND_EDGES.length;

/** In-place iterative radix-2 FFT of (re, im); n must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * cr - im[b]! * ci;
        const xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** FFT frame size: the power of two of at least 20 ms (1024 at 44.1 and 48 kHz). */
export function frameSize(sampleRate: number): number {
  let n = 256;
  while (n < 0.02 * sampleRate) n <<= 1;
  return n;
}

/** RMS amplitude per band of the mono mix of `channels`, per window of `sampleRate / rate` samples (frames × 4). */
export function bandEnergies(channels: readonly Float32Array[], sampleRate: number, rate = ENVELOPE_RATE): Float32Array {
  const length = channels.reduce((n, c) => Math.max(n, c.length), 0);
  const hop = Math.max(1, Math.round(sampleRate / rate));
  const count = Math.ceil(length / hop);
  const out = new Float32Array(count * BAND_COUNT);
  if (!length || !channels.length) return out;
  const n = frameSize(sampleRate);
  const k = 1 / channels.length;
  const mono = new Float32Array(length);
  for (const c of channels) for (let i = 0; i < c.length; i++) mono[i] = mono[i]! + c[i]! * k;
  const win = new Float64Array(n);
  let winPower = 0;
  for (let i = 0; i < n; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    winPower += win[i]! * win[i]!;
  }
  const bins = BAND_EDGES.map(([lo, hi]) => [Math.max(1, Math.round((lo * n) / sampleRate)), Math.min(n / 2, Math.round((hi * n) / sampleRate))] as const);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const norm = 2 / (n * winPower);
  for (let w = 0; w < count; w++) {
    const start = Math.round(w * hop + hop / 2 - n / 2);
    let any = false;
    for (let i = 0; i < n; i++) {
      const s = mono[start + i] ?? 0;
      re[i] = s * win[i]!;
      im[i] = 0;
      if (s !== 0) any = true;
    }
    if (!any) continue;
    fft(re, im);
    for (let b = 0; b < BAND_COUNT; b++) {
      const [lo, hi] = bins[b]!;
      let sum = 0;
      for (let i = lo; i < hi; i++) sum += re[i]! * re[i]! + im[i]! * im[i]!;
      const v = Math.sqrt(sum * norm);
      out[w * BAND_COUNT + b] = Number.isFinite(v) ? v : 0;
    }
  }
  return out;
}

/** The band energies of a decoded buffer (every channel). */
export function bufferBands(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'getChannelData'>): Float32Array {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return bandEnergies(channels, buffer.sampleRate);
}

/** The project file of the band energies: `assets/voice/<first 16 hex of the audio hash>.bands`. */
export function bandsPath(audioPath: string): string | null {
  const m = /^assets\/imported\/([0-9a-f]{8,64})\//.exec(audioPath);
  return m ? `assets/voice/${m[1]}.bands` : null;
}

export const BANDS_PATH = /^assets\/voice\/[0-9a-f]{8,64}\.bands$/;

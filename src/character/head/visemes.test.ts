import { describe, expect, it } from 'vitest';
import { BAND_COUNT, bandEnergies, bandsPath, fft } from '../../audio/bands.ts';
import { rmsEnvelope } from '../../audio/envelope.ts';
import { cleanTalk, mouthCurve } from '../../audio/voice.ts';
import { visemeAt, visemeTrack, visemeUnits } from './visemes.ts';

const RATE = 16000;

/** A synthetic utterance: segments of summed sines (Hz, amplitude) or silence, seconds each. */
function synth(segments: ReadonlyArray<{ s: number; tones: ReadonlyArray<readonly [number, number]> }>): Float32Array {
  const total = segments.reduce((a, g) => a + g.s, 0);
  const out = new Float32Array(Math.round(total * RATE));
  let at = 0;
  for (const g of segments) {
    const n = Math.round(g.s * RATE);
    for (let i = 0; i < n; i++) {
      let v = 0;
      // Voiced: a 120 Hz pulse-like source shaped by the "formants" (summed sines at the formant frequencies).
      for (const [f, a] of g.tones) v += a * Math.sin((2 * Math.PI * f * (at + i)) / RATE);
      out[at + i] = v;
    }
    at += n;
  }
  return out;
}

function track(samples: Float32Array): { track: Float32Array; bands: Float32Array } {
  const bands = bandEnergies([samples], RATE);
  const curve = mouthCurve(rmsEnvelope([samples], RATE), cleanTalk(undefined));
  return { track: visemeTrack(bands, curve), bands };
}

const O: Array<[number, number]> = [[450, 0.3], [850, 0.15]];
const EE: Array<[number, number]> = [[280, 0.3], [2300, 0.12]];
const A: Array<[number, number]> = [[750, 0.3], [1250, 0.15]];
const M: Array<[number, number]> = [[220, 0.25]];

describe('band energies', () => {
  it('finds a sine in its band', () => {
    const tone = synth([{ s: 0.3, tones: [[600, 0.5]] }]);
    const bands = bandEnergies([tone], RATE);
    const mid = 15 * BAND_COUNT;
    expect(bands[mid + 1]).toBeGreaterThan(0.25);
    expect(bands[mid + 1]).toBeLessThan(0.45);
    expect(bands[mid + 0]).toBeLessThan(0.05);
    expect(bands[mid + 2]).toBeLessThan(0.05);
  });

  it('transforms like a DFT', () => {
    const re = new Float64Array([1, 0, 0, 0, 0, 0, 0, 0]);
    const im = new Float64Array(8);
    fft(re, im);
    expect([...re]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(bandsPath('assets/imported/0123456789abcdef/line.wav')).toBe('assets/voice/0123456789abcdef.bands');
  });
});

describe('lip sync v2', () => {
  it('rounds the lips on o and u', () => {
    const { track: t } = track(synth([{ s: 0.6, tones: O }]));
    const v = visemeAt(t, 0.35);
    expect(v.round).toBeGreaterThan(0.4);
    expect(v.round).toBeGreaterThan(v.wide);
  });

  it('spreads the lips on ee', () => {
    const { track: t } = track(synth([{ s: 0.6, tones: EE }]));
    const v = visemeAt(t, 0.35);
    expect(v.wide).toBeGreaterThan(0.4);
    expect(v.wide).toBeGreaterThan(v.round);
  });

  it('opens the jaw most on a', () => {
    const a = visemeAt(track(synth([{ s: 0.6, tones: A }])).track, 0.35);
    const ee = visemeAt(track(synth([{ s: 0.6, tones: EE }])).track, 0.35);
    expect(a.open).toBeGreaterThan(ee.open);
  });

  it('closes the lips on m (the nasal hum)', () => {
    const { track: t } = track(synth([{ s: 0.4, tones: A }, { s: 0.25, tones: M }, { s: 0.4, tones: A }]));
    expect(visemeAt(t, 0.55).closed).toBeGreaterThan(0.6);
    expect(visemeAt(t, 0.2).closed).toBeLessThan(0.2);
  });

  it('closes the lips before a plosive onset (b, p)', () => {
    const { track: t } = track(synth([{ s: 0.4, tones: A }, { s: 0.08, tones: [] }, { s: 0.4, tones: A }]));
    const gapEnd = visemeAt(t, 0.47);
    expect(gapEnd.closed).toBeGreaterThan(0.6);
    expect(gapEnd.open).toBeLessThan(0.3);
  });

  it('maps shapes to units', () => {
    const round = visemeUnits({ open: 0.2, wide: 0, round: 1, closed: 0 });
    expect(round.mouthPucker).toBeGreaterThan(0.5);
    const closed = visemeUnits({ open: 0, wide: 0, round: 0, closed: 1 });
    expect(closed.mouthPressLeft).toBeGreaterThan(0.3);
    expect(closed.jawOpen).toBe(0);
    const wide = visemeUnits({ open: 0.3, wide: 1, round: 0, closed: 0 });
    expect(wide.mouthStretchLeft).toBeGreaterThan(0.4);
  });
});

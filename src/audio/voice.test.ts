// V1 (SPEC §31): voice envelopes, the mouth mapping and the talk sampler.
import { describe, expect, it } from 'vitest';
import { talkAt, talkGestureBlocks, talkLine, withTalkGestures } from '../animation/talk.ts';
import type { AudioClip } from '../animation/timeline/model.ts';
import { decodeEnvelope, encodeEnvelope, ENVELOPE_RATE, envelopePath, rmsEnvelope } from './envelope.ts';
import { cleanTalk, curveAt, DEFAULT_TALK, mouthCurve, speakingLevel, talkPeaks } from './voice.ts';

const SR = 8000;

/** Seconds of a sine at `amp` (0 = silence). */
function tone(seconds: number, amp: number, hz = 220): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Syllables: `n` bursts of `on` seconds separated by `off` seconds of silence. */
function syllables(n: number, on = 0.18, off = 0.12, amp = 0.5): Float32Array {
  const parts: Float32Array[] = [];
  for (let i = 0; i < n; i++) parts.push(tone(on, amp), tone(off, 0));
  return concat(...parts);
}

describe('rmsEnvelope', () => {
  it('gives 100 values per second with the RMS of each window', () => {
    const env = rmsEnvelope([tone(1, 0.5)], SR);
    expect(env.length).toBe(ENVELOPE_RATE);
    // RMS of a sine is amp / √2.
    expect(env[50]!).toBeCloseTo(0.5 / Math.SQRT2, 1);
  });

  it('mixes channels to mono', () => {
    const a = tone(0.1, 0.5);
    const b = a.map((v) => -v);
    expect(Math.max(...rmsEnvelope([a, b], SR))).toBeLessThan(1e-6);
  });

  it('is zero in silence and keeps a short last window', () => {
    const env = rmsEnvelope([new Float32Array(Math.round(0.105 * SR))], SR);
    expect(env.length).toBe(11);
    expect(Math.max(...env)).toBe(0);
  });

  it('round-trips through its file bytes', () => {
    const env = rmsEnvelope([syllables(3)], SR);
    const back = decodeEnvelope(encodeEnvelope(env));
    expect([...back]).toEqual([...env]);
    expect(envelopePath('assets/imported/0123456789abcdef/line.mp3')).toBe('assets/voice/0123456789abcdef.env');
    expect(envelopePath('elsewhere/x.mp3')).toBeNull();
  });
});

describe('mouth mapping', () => {
  const env = rmsEnvelope([concat(tone(0.5, 0), syllables(6), tone(0.6, 0))], SR);
  const talk = cleanTalk(undefined);

  it('stays closed in silence and opens while speaking', () => {
    const curve = mouthCurve(env, talk);
    expect(curveAt(curve, 0.2)).toBe(0);
    let top = 0;
    for (let t = 0.5; t < 2.3; t += 0.01) top = Math.max(top, curveAt(curve, t));
    expect(top).toBeGreaterThan(0.6);
    expect(top).toBeLessThanOrEqual(talk.maxOpen + 1e-6);
    // Closed again 0.4 s into the trailing silence (release 80 ms).
    expect(curveAt(curve, 2.75)).toBe(0);
  });

  it('closes between syllables (release) without stepping at every window (attack)', () => {
    const curve = mouthCurve(env, talk);
    // Mid-gap of the first syllable pair (gap 0.68–0.80 s): well below the open value.
    expect(curveAt(curve, 0.79)).toBeLessThan(curveAt(curve, 0.66) * 0.5);
    // One window into a syllable it is not fully open yet (one-pole attack).
    expect(curveAt(curve, 0.51)).toBeLessThan(curveAt(curve, 0.6));
  });

  it('follows sensitivity and max open', () => {
    const at = (t: Partial<typeof talk>): number => {
      const c = mouthCurve(env, cleanTalk({ ...talk, ...t }));
      return Math.max(...c);
    };
    expect(at({ maxOpen: 0.4 })).toBeLessThan(at({ maxOpen: 0.9 }));
    expect(at({ maxOpen: 0.4 })).toBeLessThanOrEqual(0.4 + 1e-6);
    const quiet = rmsEnvelope([concat(syllables(3, 0.18, 0.12, 0.5), syllables(3, 0.18, 0.12, 0.12))], SR);
    const soft = (s: number): number => curveAt(mouthCurve(quiet, cleanTalk({ ...talk, sensitivity: s })), 1.35);
    expect(soft(2)).toBeGreaterThan(soft(0.5));
  });

  it('gates quiet noise', () => {
    const noise = rmsEnvelope([tone(1, 0.002)], SR);
    expect(speakingLevel(noise, -45)).toBe(0);
    expect(Math.max(...mouthCurve(noise, talk))).toBe(0);
  });

  it('cleans settings into range', () => {
    const t = cleanTalk({ sensitivity: 99, maxOpen: -1, gateDb: Number.NaN, gesture: true });
    expect(t.sensitivity).toBe(4);
    expect(t.maxOpen).toBe(0);
    expect(t.gateDb).toBe(DEFAULT_TALK.gateDb);
    expect(t.gesture).toBe(true);
  });

  it('finds loud syllables, at least the minimum gap (0.32 s) apart', () => {
    const peaks = talkPeaks(mouthCurve(env, talk));
    // Six syllables 0.3 s apart: neighbours closer than the gap merge.
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    expect(peaks.length).toBeLessThanOrEqual(6);
    for (let i = 1; i < peaks.length; i++) expect(peaks[i]!.t - peaks[i - 1]!.t).toBeGreaterThanOrEqual(0.32 - 1e-9);
  });
});

describe('talk sampler', () => {
  const env = rmsEnvelope([concat(syllables(5), tone(0.5, 0))], SR);
  const clip: AudioClip = {
    id: 'v1', source: { type: 'file', assetId: 'audio.x' }, start: 2, trimIn: 0, trimOut: 0, volume: 0.2,
    fadeIn: 0, fadeOut: 0, timeBase: 'scene', talk: cleanTalk({ gesture: true }),
  };
  const line = talkLine(clip, env, 2);

  it('opens the mouth only while the line plays, whatever its volume', () => {
    expect(talkAt([line], 1.9).mouth).toBe(0);
    let top = 0;
    for (let t = 2; t < 3.5; t += 0.01) top = Math.max(top, talkAt([line], t).mouth);
    expect(top).toBeGreaterThan(0.5);
    expect(talkAt([line], 4.2).mouth).toBe(0);
  });

  it('is stateless (the same t gives the same frame) and nods a little', () => {
    const a = talkAt([line], 2.37);
    expect(talkAt([line], 2.37)).toEqual(a);
    let nod = 0;
    for (let t = 2; t < 4; t += 0.01) nod = Math.max(nod, Math.abs(talkAt([line], t).pitch));
    expect(nod).toBeGreaterThan(0.005);
    expect(nod).toBeLessThanOrEqual(0.2);
  });

  it('bobs the head when there is no mouth morph', () => {
    let calm = 0;
    let bob = 0;
    const still = { ...line, nods: 0 };
    for (let t = 2; t < 3.5; t += 0.01) {
      calm = Math.max(calm, Math.abs(talkAt([still], t).pitch));
      bob = Math.max(bob, Math.abs(talkAt([still], t, true).pitch));
    }
    expect(calm).toBe(0);
    expect(bob).toBeGreaterThan(0.05);
  });

  it('adds gesture blocks around the user upper blocks', () => {
    const user = { id: 'u', clipId: 'clip.point', start: 2.5, length: 0.5, speed: 1, offset: 0, weight: 1, blendIn: 0.2, blendOut: 0.2, loop: false };
    const blocks = talkGestureBlocks([clip], [user], () => 2);
    expect(blocks.map((b) => [b.start, b.start + b.length])).toEqual([[3, 4]]);
    expect(blocks[0]!.clipId).toBe('clip.talking');
    const layers = withTalkGestures({ upper: [user] }, [clip], () => 2);
    expect(layers?.upper?.length).toBe(2);
    expect(withTalkGestures({ upper: [user] }, [{ ...clip, talk: cleanTalk(undefined) }], () => 2)?.upper?.length).toBe(1);
  });
});

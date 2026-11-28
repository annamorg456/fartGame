// The game's own small sounds (docs/GAME_PLAN.md §11, GAME_BATCHES S3.6): synthesized in the browser with Web Audio,
// nothing recorded or copied (no meme sounds, no game sounds). They play through the live mixer's master bus, so the
// settings' volume covers them. The farts stay the deep recordings (never synthesized, never pitch-shifted).
import { mixer } from '../../app/audioActions.ts';

/** The audio context and the bus to play into (null before the first gesture or without Web Audio). */
export function audioOut(): { ctx: AudioContext; out: AudioNode } | null {
  const ctx = mixer.context();
  const out = mixer.output;
  return ctx && out ? { ctx, out } : null;
}

export interface ToneOpts {
  type?: OscillatorType;
  /** Hz at the start, and (optionally) at the end of the tone. */
  from: number;
  to?: number;
  /** Seconds from now. */
  at?: number;
  length: number;
  gain?: number;
  attack?: number;
  /** Vibrato depth (Hz) and rate. */
  vibrato?: { depth: number; rate: number };
}

/** One tone with a soft attack and an exponential release. */
export function tone(ctx: AudioContext, out: AudioNode, o: ToneOpts): void {
  const t = ctx.currentTime + (o.at ?? 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.from, t);
  if (o.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + o.length);
  if (o.vibrato) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = o.vibrato.rate;
    depth.gain.value = o.vibrato.depth;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + o.length + 0.05);
  }
  const peak = o.gain ?? 0.2;
  const attack = o.attack ?? 0.008;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.length);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + o.length + 0.05);
}

let noiseBuffer: AudioBuffer | null = null;

/** A short burst of filtered noise (a tick, a soft crash). */
export function noise(ctx: AudioContext, out: AudioNode, o: { at?: number; length: number; gain?: number; freq: number; q?: number; type?: BiquadFilterType }): void {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.5), ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    // A fixed pattern (a cheap LCG), so the sounds are the same every time.
    let s = 12345;
    for (let i = 0; i < data.length; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      data[i] = (s / 0x7fffffff) * 2 - 1;
    }
  }
  const t = ctx.currentTime + (o.at ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.value = o.freq;
  f.Q.value = o.q ?? 1;
  const g = ctx.createGain();
  g.gain.setValueAtTime(o.gain ?? 0.1, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.length);
  src.connect(f).connect(g).connect(out);
  src.start(t, 0, Math.min(1.4, o.length + 0.05));
}

/** Equal-tempered pitch: semitones from A4 (440 Hz). */
export const pitch = (semitones: number): number => 440 * Math.pow(2, semitones / 12);

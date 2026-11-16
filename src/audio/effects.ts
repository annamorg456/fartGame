// Sound effects of the editor (SPEC §24.2, SND1): muffle (through clothes or a blanket: a low-pass), room echo (a seeded
// Freeverb-style network of combs and all-passes, sized per room) and the edits of imported files (trim, speed with
// keep-pitch, pitch shift, muffle, room, volume, fades). Plain JS, deterministic: same input, params and seed, same
// samples.
import { Biquad, declick, normalize, OnePole, Rng, softClip } from './dsp.ts';
import { type RoomKind, ROOM_KINDS, SURFACE_KINDS, type SurfaceKind, type SynthParams } from './synth.ts';
import { speedAndPitch } from './timeStretch.ts';

/** Seconds of echo tail each room adds after the dry sound. */
export const ROOM_TAIL: Readonly<Record<RoomKind, number>> = { none: 0, small: 0.3, bathroom: 0.8, hall: 1.6 };
export const ROOM_LABELS: Readonly<Record<RoomKind, string>> = { none: 'None', small: 'Small room', bathroom: 'Bathroom', hall: 'Big hall' };

interface RoomShape {
  size: number;
  feedback: number;
  damp: number;
  preDelay: number;
}

const ROOMS: Readonly<Record<Exclude<RoomKind, 'none'>, RoomShape>> = {
  small: { size: 0.35, feedback: 0.6, damp: 0.4, preDelay: 0.004 },
  bathroom: { size: 0.55, feedback: 0.8, damp: 0.08, preDelay: 0.007 },
  hall: { size: 1, feedback: 0.86, damp: 0.3, preDelay: 0.025 },
};

/** Freeverb comb and all-pass lengths (samples at 44.1 kHz). */
const COMBS = [1116, 1188, 1277, 1356, 1422, 1557];
const ALLPASS = [556, 441, 341];

/** Low-pass in place: 0 = off, 1 = heavily muffled (cutoff 8 kHz → 250 Hz, two 12 dB stages). */
export function applyMuffle(samples: Float32Array, amount: number, sampleRate: number): void {
  if (!(amount > 0)) return;
  const cutoff = 8000 * Math.pow(250 / 8000, Math.min(1, amount));
  const a = new Biquad('lowpass', cutoff, 0.707, sampleRate);
  const b = new Biquad('lowpass', cutoff, 0.707, sampleRate);
  for (let i = 0; i < samples.length; i++) samples[i] = b.process(a.process(samples[i]!));
}

/** The dry sound plus a room's echo (`mix` 0–1); the result is longer by the room's tail. */
export function applyRoom(samples: Float32Array, room: RoomKind, mix: number, seed: number, sampleRate: number): Float32Array {
  if (room === 'none' || !(ROOM_KINDS as readonly string[]).includes(room)) return samples;
  const shape = ROOMS[room];
  const rng = new Rng(seed ^ 0x5eed);
  const scale = (sampleRate / 44100) * shape.size;
  const combs = COMBS.map((len) => ({ buf: new Float32Array(Math.max(8, Math.round(len * scale * rng.range(0.96, 1.04)))), i: 0, lp: 0 }));
  const alls = ALLPASS.map((len) => ({ buf: new Float32Array(Math.max(4, Math.round(len * scale * rng.range(0.96, 1.04)))), i: 0 }));
  const pre = Math.round(shape.preDelay * sampleRate);
  const tail = Math.round(ROOM_TAIL[room] * sampleRate);
  const n = samples.length + tail;
  const out = new Float32Array(n);
  const wetGain = (0.9 / combs.length) * Math.min(1, Math.max(0, mix));
  for (let k = 0; k < n; k++) {
    const x = k - pre >= 0 && k - pre < samples.length ? samples[k - pre]! : 0;
    let acc = 0;
    for (const c of combs) {
      const y = c.buf[c.i]!;
      c.lp = y * (1 - shape.damp) + c.lp * shape.damp;
      c.buf[c.i] = x + c.lp * shape.feedback;
      c.i = (c.i + 1) % c.buf.length;
      acc += y;
    }
    for (const a of alls) {
      const b = a.buf[a.i]!;
      a.buf[a.i] = acc + b * 0.5;
      a.i = (a.i + 1) % a.buf.length;
      acc = b - acc;
    }
    // The tail fades out over its last 40 % so it never stops abruptly.
    const fade = k < samples.length + tail * 0.6 ? 1 : Math.max(0, (n - k) / (tail * 0.4));
    out[k] = ((k < samples.length ? samples[k]! : 0) + acc * wetGain) * fade;
  }
  return out;
}

/** True when the synth params ask for muffle, a room or a surface. */
export const hasSynthEffects = (p: SynthParams): boolean =>
  (p.muffle ?? 0) > 0 || (p.room !== undefined && p.room !== 'none') || (p.surface !== undefined && p.surface !== 'none');

/** Surface, muffle and room on a dry render, normalised again to 0.9 × volume (muffled sounds a little quieter). */
export function synthEffects(dry: Float32Array, p: SynthParams, seed: number, sampleRate: number): Float32Array {
  if (!hasSynthEffects(p)) return dry;
  const muffle = p.muffle ?? 0;
  if (p.surface && p.surface !== 'none') applySurface(dry, p.surface, seed, sampleRate);
  applyMuffle(dry, muffle, sampleRate);
  const out = applyRoom(dry, p.room ?? 'none', p.roomMix ?? 0.35, seed, sampleRate);
  normalize(out, 0.9 * p.volume * (1 - 0.3 * muffle));
  declick(out, sampleRate);
  return out;
}

export const SURFACE_LABELS: Readonly<Record<SurfaceKind, string>> = {
  none: 'None', wood: 'Wooden chair', plastic: 'Plastic chair', couch: 'Couch', bathtub: 'Bathtub',
};

interface Mode {
  hz: number;
  q: number;
  gain: number;
}

const SURFACE_MODES: Readonly<Record<'wood' | 'plastic' | 'bathtub', readonly Mode[]>> = {
  wood: [{ hz: 190, q: 9, gain: 0.55 }, { hz: 430, q: 11, gain: 0.4 }, { hz: 980, q: 13, gain: 0.25 }, { hz: 2100, q: 15, gain: 0.12 }],
  plastic: [{ hz: 320, q: 14, gain: 0.45 }, { hz: 760, q: 16, gain: 0.4 }, { hz: 1650, q: 18, gain: 0.3 }, { hz: 3100, q: 20, gain: 0.15 }],
  bathtub: [{ hz: 240, q: 6, gain: 0.3 }, { hz: 1180, q: 5, gain: 0.25 }],
};

/**
 * SND2 surface (in place, same length): resonant filters for the seat plus a seeded layer. Wooden chair: wood modes and
 * a rattle (short clicks on loud moments); plastic chair: hollow modes with a little buzz; couch: a muffled thump
 * (low-pass and a low resonance); bathtub: underwater low-pass, a tub resonance and seeded bubbles.
 */
export function applySurface(x: Float32Array, surface: SurfaceKind, seed: number, sampleRate: number): void {
  if (surface === 'none' || !(SURFACE_KINDS as readonly string[]).includes(surface)) return;
  const rng = new Rng((seed ^ 0x5a7f) >>> 0);
  const follow = new OnePole(30, sampleRate);
  const modes = surface === 'couch' ? [] : SURFACE_MODES[surface].map((m) => ({ ...m, f: new Biquad('bandpass', m.hz * rng.range(0.96, 1.04), m.q, sampleRate) }));
  const lp1 = new Biquad('lowpass', surface === 'couch' ? 650 : 1800, 0.707, sampleRate);
  const lp2 = new Biquad('lowpass', surface === 'couch' ? 650 : 1800, 0.707, sampleRate);
  const thump = new Biquad('bandpass', 85, 1.4, sampleRate);
  const click = new Biquad('bandpass', 3800, 1.5, sampleRate);
  let peak = 1e-6;
  let clickLeft = 0;
  const bubbles: Array<{ age: number; life: number; freq: number; amp: number; phase: number }> = [];
  for (let i = 0; i < x.length; i++) {
    const dry = x[i]!;
    const env = follow.process(Math.abs(dry));
    peak = Math.max(peak * 0.99995, env);
    const loud = env / peak;
    let res = 0;
    for (const m of modes) res += m.f.process(dry) * m.gain;
    let y: number;
    if (surface === 'wood') {
      if (clickLeft <= 0 && loud > 0.5 && rng.next() < (loud * 90) / sampleRate) clickLeft = Math.round(rng.range(0.002, 0.006) * sampleRate);
      const rattle = clickLeft-- > 0 ? click.process(rng.signed()) * env * 3 : click.process(0);
      y = dry * 0.75 + res * 2.2 + rattle;
    } else if (surface === 'plastic') {
      y = dry * 0.7 + res * 2.4 + softClip(res * 6) * 0.12;
    } else if (surface === 'couch') {
      y = lp2.process(lp1.process(dry)) * 1.1 + thump.process(dry) * 1.6;
    } else {
      if (bubbles.length < 24 && rng.next() < (loud * loud * 70) / sampleRate) {
        bubbles.push({ age: 0, life: rng.range(0.008, 0.04) * sampleRate, freq: rng.range(280, 1500), amp: rng.range(0.4, 1) * env * 4, phase: 0 });
      }
      let pops = 0;
      for (let k = bubbles.length - 1; k >= 0; k--) {
        const b = bubbles[k]!;
        const a = b.age / b.life;
        b.phase += (b.freq * (1 + 0.9 * a)) / sampleRate;
        pops += Math.sin(2 * Math.PI * b.phase) * b.amp * Math.exp(-3.5 * a) * Math.min(1, b.age / 16);
        if (++b.age >= b.life) bubbles.splice(k, 1);
      }
      y = lp2.process(lp1.process(dry)) * 0.9 + res * 1.2 + pops;
    }
    x[i] = Number.isFinite(y) ? y : 0;
  }
}

/** Seconds a room adds to a synth render. */
export const synthTail = (p: SynthParams): number => ROOM_TAIL[p.room ?? 'none'];

/**
 * Edits of an imported sound (SPEC §24.2), baked into the buffer the clip plays (the clip's own trims and fades still
 * apply on top). Every field is optional; absent = unchanged.
 */
export interface FileEdits {
  /** Seconds cut from the start / end of the file. */
  trimStart?: number;
  trimEnd?: number;
  /** 0.5–2×. */
  speed?: number;
  /** false = tape style (the pitch follows the speed). Absent = the pitch stays. */
  keepPitch?: boolean;
  /** Semitones (−12…12). */
  pitch?: number;
  /** 0–1. */
  muffle?: number;
  room?: RoomKind;
  roomMix?: number;
  /** SND2: what they sit on. */
  surface?: SurfaceKind;
  /** Gain 0–2. */
  volume?: number;
  /** Seconds. */
  fadeIn?: number;
  fadeOut?: number;
}

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;

/** Clean edits (clamped; neutral values dropped), or undefined when nothing is edited. */
export function cleanFileEdits(e: FileEdits | undefined): FileEdits | undefined {
  if (!e) return undefined;
  const out: FileEdits = {};
  const set = <K extends keyof FileEdits>(key: K, value: FileEdits[K] | undefined, neutral: FileEdits[K]): void => {
    if (value !== undefined && value !== neutral) out[key] = value;
  };
  set('trimStart', num(e.trimStart, 0, 3600), 0);
  set('trimEnd', num(e.trimEnd, 0, 3600), 0);
  set('speed', num(e.speed, 0.5, 2), 1);
  if (e.keepPitch === false) out.keepPitch = false;
  set('pitch', num(e.pitch, -12, 12), 0);
  set('muffle', num(e.muffle, 0, 1), 0);
  if (e.room && e.room !== 'none' && (ROOM_KINDS as readonly string[]).includes(e.room)) {
    out.room = e.room;
    set('roomMix', num(e.roomMix, 0, 1), undefined);
  }
  if (e.surface && e.surface !== 'none' && (SURFACE_KINDS as readonly string[]).includes(e.surface)) out.surface = e.surface;
  set('volume', num(e.volume, 0, 2), 1);
  set('fadeIn', num(e.fadeIn, 0, 60), 0);
  set('fadeOut', num(e.fadeOut, 0, 60), 0);
  return Object.keys(out).length ? out : undefined;
}

/** Seconds of an edited file (pure from the document: the file's recorded duration and the edits). */
export function editedDuration(duration: number, edits: FileEdits | undefined): number {
  if (!edits) return duration;
  const trimmed = Math.max(0.02, duration - (edits.trimStart ?? 0) - (edits.trimEnd ?? 0));
  return trimmed / (edits.speed ?? 1) + ROOM_TAIL[edits.room ?? 'none'];
}

/** Applies the edits to every channel of a decoded file (pure). */
export function processFile(channels: readonly Float32Array[], sampleRate: number, edits: FileEdits): Float32Array[] {
  const e = cleanFileEdits(edits);
  if (!e) return channels.map((c) => c.slice());
  const out = channels.map((input, ch) => {
    const a = Math.min(input.length - 1, Math.round((e.trimStart ?? 0) * sampleRate));
    const b = Math.max(a + 1, input.length - Math.round((e.trimEnd ?? 0) * sampleRate));
    let x: Float32Array = input.slice(Math.max(0, a), b);
    if ((e.speed ?? 1) !== 1 || (e.pitch ?? 0) !== 0) {
      x = speedAndPitch(x, { speed: e.speed ?? 1, keepPitch: e.keepPitch !== false, semitones: e.pitch ?? 0, sampleRate });
    }
    if (e.surface) applySurface(x, e.surface, 23 + ch, sampleRate);
    applyMuffle(x, e.muffle ?? 0, sampleRate);
    if (e.room) x = applyRoom(x, e.room, e.roomMix ?? 0.35, 17 + ch, sampleRate);
    const gain = e.volume ?? 1;
    const fadeIn = Math.round((e.fadeIn ?? 0) * sampleRate);
    const fadeOut = Math.round((e.fadeOut ?? 0) * sampleRate);
    for (let i = 0; i < x.length; i++) {
      let g = gain;
      if (fadeIn > 0 && i < fadeIn) g *= i / fadeIn;
      if (fadeOut > 0 && i > x.length - fadeOut) g *= (x.length - i) / fadeOut;
      x[i] = x[i]! * g;
    }
    declick(x, sampleRate);
    return x;
  });
  // One limiter for every channel, so a stereo file keeps its balance.
  let peak = 0;
  for (const x of out) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
  if (peak > 0.99) for (const x of out) for (let i = 0; i < x.length; i++) x[i] = (x[i]! * 0.99) / peak;
  return out;
}

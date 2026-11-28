// The free-roam music (GAME_BATCHES S3.6: "a CC0 or self-made music loop"): a self-made loop synthesized live with Web
// Audio (audio/synth.ts), nothing recorded or copied. Eight bars in F major at 92 BPM: a soft triangle pad, a plucked
// bass on beats 1 and 3, a light tick on the off-beats, a muted thump on 2 and 4, and a small pentatonic tune. It fades
// in for free roam and out for cut scenes, talk scenes and sessions (the films' own sounds play there). Quiet, and under
// the settings' volume like everything else.
import { audioOut, noise, tone } from './synth.ts';

const BPM = 92;
const EIGHTH = 60 / BPM / 2;
/** Pad chords per bar (semitones from A4) and the bass root. */
const BARS: ReadonlyArray<{ pad: readonly number[]; bass: number }> = [
  { pad: [-16, -12, -9], bass: -28 }, // F
  { pad: [-16, -12, -7], bass: -31 }, // Dm/F
  { pad: [-11, -7, -4], bass: -23 }, // Bb
  { pad: [-9, -5, -2], bass: -21 }, // C
  { pad: [-16, -12, -9], bass: -28 }, // F
  { pad: [-12, -9, -5], bass: -24 }, // Am
  { pad: [-11, -7, -4], bass: -23 }, // Bb
  { pad: [-11, -9, -5, -2], bass: -21 }, // C7
];
/** The tune, eight eighths a bar (null: a rest). */
const TUNE: ReadonlyArray<number | null> = [
  0, null, 3, null, 5, 3, 0, null,
  -4, null, 0, null, 3, null, 0, null,
  5, null, 3, null, 0, null, -4, null,
  -2, null, 0, null, -2, null, null, null,
  0, null, 3, null, 8, null, 5, 3,
  3, null, 0, null, null, null, -2, null,
  -4, null, -2, null, 0, null, 3, null,
  5, null, 3, null, 0, null, -2, null,
];
const LEVEL = 0.5;

class MusicLoop {
  private bus: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextAt = 0;
  private on = false;
  private offAt = 0;

  /** Fades the loop in (free roam) or out. */
  set(on: boolean): void {
    if (on === this.on) return;
    const a = audioOut();
    if (!a) return;
    const { ctx, out } = a;
    this.on = on;
    if (!this.bus) {
      this.bus = ctx.createGain();
      this.bus.gain.value = 0;
      this.bus.connect(out);
    }
    const g = this.bus.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(g.value, ctx.currentTime);
    g.linearRampToValueAtTime(on ? LEVEL : 0, ctx.currentTime + (on ? 2.0 : 0.8));
    if (on && !this.timer) {
      this.nextAt = ctx.currentTime + 0.1;
      this.timer = setInterval(() => this.schedule(), 100);
    }
    if (!on) this.offAt = ctx.currentTime + 1.0;
  }

  /** Writes the notes due in the next 0.3 s. */
  private schedule(): void {
    const a = audioOut();
    if (!a || !this.bus) return;
    const { ctx } = a;
    if (!this.on && ctx.currentTime > this.offAt) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    while (this.nextAt < ctx.currentTime + 0.3) {
      this.note(ctx, this.bus, this.step, this.nextAt - ctx.currentTime);
      this.step = (this.step + 1) % (BARS.length * 8);
      this.nextAt += EIGHTH;
    }
  }

  private note(ctx: AudioContext, out: AudioNode, step: number, at: number): void {
    const bar = BARS[Math.floor(step / 8)]!;
    const i = step % 8;
    if (i === 0) for (const p of bar.pad) tone(ctx, out, { type: 'triangle', from: 440 * Math.pow(2, p / 12), at, length: EIGHTH * 8, gain: 0.022, attack: 0.25 });
    if (i === 0 || i === 4) tone(ctx, out, { type: 'sine', from: 440 * Math.pow(2, (bar.bass + (i === 4 ? 7 : 0)) / 12), at, length: 0.45, gain: 0.09, attack: 0.01 });
    if (i === 2 || i === 6) tone(ctx, out, { type: 'sine', from: 150, to: 70, at, length: 0.14, gain: 0.07, attack: 0.004 });
    if (i % 2 === 1) noise(ctx, out, { at, length: 0.05, gain: 0.018, freq: 7000, q: 0.7, type: 'highpass' });
    const n = TUNE[step];
    if (n !== null && n !== undefined) tone(ctx, out, { type: 'triangle', from: 440 * Math.pow(2, n / 12), at, length: 0.32, gain: 0.04, attack: 0.006 });
  }
}

/** The game's one music loop. */
export const music = new MusicLoop();

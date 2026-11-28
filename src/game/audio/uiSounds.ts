// The UI's sounds (GAME_BATCHES S3.6), self-made with Web Audio (audio/synth.ts): a click for buttons and choices, a
// tone per bar hit (higher for a better hit, a bright stab for DEADLY), a soft ping for a new line, a rising jingle
// for a new chapter, and the faint's sting (a descending whistle, a thud, a soft crash: made in-house, no meme sound).
import type { HitZone } from '../core/stink.ts';
import { audioOut, noise, pitch, tone } from './synth.ts';

export type UiSound = 'click' | 'line' | 'open' | 'close' | 'chapter' | 'faint' | 'toast';

let last = 0;

/** Plays a UI sound now (quietly; a click right after another is skipped). */
export function uiSound(kind: UiSound): void {
  const a = audioOut();
  if (!a) return;
  const { ctx, out } = a;
  const now = ctx.currentTime;
  if (kind === 'click' && now - last < 0.04) return;
  last = now;
  switch (kind) {
    case 'click':
      tone(ctx, out, { type: 'triangle', from: pitch(15), to: pitch(22), length: 0.07, gain: 0.07 });
      return;
    case 'line':
      tone(ctx, out, { from: pitch(19), length: 0.12, gain: 0.035 });
      return;
    case 'toast':
      tone(ctx, out, { from: pitch(14), length: 0.1, gain: 0.03 });
      tone(ctx, out, { from: pitch(21), at: 0.06, length: 0.14, gain: 0.03 });
      return;
    case 'open':
      tone(ctx, out, { type: 'triangle', from: pitch(7), length: 0.09, gain: 0.06 });
      tone(ctx, out, { type: 'triangle', from: pitch(14), at: 0.07, length: 0.12, gain: 0.06 });
      return;
    case 'close':
      tone(ctx, out, { type: 'triangle', from: pitch(14), length: 0.09, gain: 0.06 });
      tone(ctx, out, { type: 'triangle', from: pitch(7), at: 0.07, length: 0.12, gain: 0.06 });
      return;
    case 'chapter':
      [0, 4, 7, 12, 16].forEach((s, i) => tone(ctx, out, { type: 'triangle', from: pitch(3 + s), at: i * 0.11, length: 0.5, gain: 0.07 }));
      return;
    case 'faint':
      // A slide whistle falling, a low thud, a soft crash.
      tone(ctx, out, { from: 1400, to: 180, length: 1.0, gain: 0.12, vibrato: { depth: 18, rate: 9 } });
      tone(ctx, out, { from: 70, to: 38, at: 0.95, length: 0.45, gain: 0.35, attack: 0.004 });
      noise(ctx, out, { at: 0.95, length: 0.9, gain: 0.12, freq: 2600, q: 0.6, type: 'highpass' });
      return;
  }
}

/** The bar hit's tone (a better hit sounds higher; DEADLY a bright chord). */
export function hitSound(zone: HitZone): void {
  const a = audioOut();
  if (!a) return;
  const { ctx, out } = a;
  const base = { dud: -12, weak: -5, normal: 0, strong: 5, deadly: 12 }[zone];
  tone(ctx, out, { type: 'square', from: pitch(base), length: 0.09, gain: 0.025 });
  if (zone === 'strong' || zone === 'deadly') tone(ctx, out, { type: 'triangle', from: pitch(base + 7), at: 0.05, length: 0.16, gain: 0.05 });
  if (zone === 'deadly') {
    tone(ctx, out, { type: 'triangle', from: pitch(base + 12), at: 0.1, length: 0.3, gain: 0.06 });
    noise(ctx, out, { length: 0.25, gain: 0.05, freq: 5000, q: 0.8, type: 'highpass' });
  }
}

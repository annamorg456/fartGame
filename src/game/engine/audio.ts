// The lean runtime's sounds (docs/EFFICIENCY_PLAN.md §4.1): one AudioContext, a master gain (the settings' volume),
// the baked Opus files (game-pack sounds) decoded on first use. Deep fart recordings and his voices, played as they
// are: never slowed or pitch-shifted (playbackRate 1, the fixed rule). Runs of 2 to 3 farts are separate plays.
import { GAME_BASE, loadPack } from './assets.ts';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let volume = 0.8;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
const lastPick = new Map<string, number>();

/** The context (created and resumed on a gesture; null before). */
export function audioContext(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return ctx;
}

export function audioBus(): { ctx: AudioContext; out: AudioNode } | null {
  const c = audioContext();
  return c && master ? { ctx: c, out: master } : null;
}

export function setVolume(v: number): void {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = volume;
}

function buffer(path: string): Promise<AudioBuffer | null> {
  let p = buffers.get(path);
  if (!p) {
    p = fetch(`${GAME_BASE}${path}`).then(async (r) => {
      const c = audioContext();
      if (!r.ok || !c) return null;
      return c.decodeAudioData(await r.arrayBuffer());
    }).catch(() => null);
    buffers.set(path, p);
  }
  return p;
}

/** Fetches and decodes the first few files of each category ahead (the first fart plays on time; the rest on use). */
export async function preloadSounds(categories: readonly string[], perCategory = 2): Promise<void> {
  const pack = await loadPack();
  await Promise.all(categories.flatMap((c) => (pack.sounds?.[c] ?? []).slice(0, perCategory).map((f) => buffer(f))));
}

/** Plays one file of a category `delay` seconds from now (never the same file twice running); `gain` 0–1. */
export async function playSound(category: string, delay = 0, gain = 1): Promise<number> {
  // The planned start, taken before any load: a file fetched and decoded on first use still lands on its beat.
  const when = (audioContext()?.currentTime ?? 0) + Math.max(0, delay);
  const pack = await loadPack();
  const files = pack.sounds?.[category];
  if (!files?.length) return 0;
  let i = Math.floor(Math.random() * files.length);
  if (files.length > 1 && i === lastPick.get(category)) i = (i + 1) % files.length;
  lastPick.set(category, i);
  const buf = await buffer(files[i]!);
  const c = audioContext();
  if (!buf || !c || !master) return 0;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 1;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.start(Math.max(c.currentTime, when));
  return buf.duration;
}

/**
 * A fart: a deep recording of 3 s or more (the user: "make all farts especially the ones to sniff at LEAST 3 seconds
 * long"; game-pack sounds `fart.deep`, played as recorded), sometimes a run of 1 or 2 short ones after it. Resolves
 * with the seconds it lasts (the cloud keeps coming from her hips that long). `long` (a strong one) is a little louder.
 */
export async function playFart(long: boolean, run = 1, delay = 0): Promise<number> {
  let at = delay;
  const first = (await playSound('fart.deep', at, long ? 0.95 : 0.85)) || (await playSound(long ? 'fart.long' : 'fart.short', at, 0.9));
  at += first;
  for (let k = 1; k < run; k++) {
    at += 0.45 + Math.random() * 0.6;
    at += await playSound('fart.short', at, 0.8);
  }
  return at - delay;
}

/** The studio's voice ids (lib.sniff, lib.mmm_m, ...) as the packed categories. */
export function playVoice(sound: string, delay = 0): void {
  void playSound(sound.startsWith('lib.') ? sound : `lib.${sound}`, delay, 0.75);
}

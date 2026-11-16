// Frame-time math of the deterministic offline loop (SPEC §27, B15): output frame times, sub-sample times through the
// time remap, sub-pixel jitter and the pre-roll that warms up the recorded histories (follow smoothing, particle
// paths, crossfades) before the first rendered sample. Pure functions, unit-tested in frameTimes.test.ts.
import { sceneAt, type TimeMap } from '../cameras/timeRemap.ts';

/** One render of the scene: output time τ (ruler), scene time t = R(τ), and a sub-pixel jitter in output pixels. */
export interface FrameSample {
  outTime: number;
  sceneTime: number;
  /** Sub-pixel offset in output pixels, each component in [-0.5, 0.5). */
  jitter: readonly [number, number];
}

const EPS = 1e-9;

/** Output time of frame `n`: τ = start + n / fps. */
export function frameTime(start: number, fps: number, n: number): number {
  return start + n / fps;
}

/** Frames in the output range [start, end) at `fps` (at least one when the range is not empty). */
export function frameCount(start: number, end: number, fps: number): number {
  if (!(fps > 0) || !(end > start)) return 0;
  return Math.max(1, Math.ceil((end - start) * fps - 1e-6));
}

/**
 * Shutter offsets (output seconds) of `samples` sub-samples centred on the frame time: shutter · ((s + ½)/S − ½) / fps.
 * One sample sits exactly on the frame time.
 */
export function shutterOffsets(samples: number, fps: number, shutter: number): number[] {
  const count = Math.max(1, Math.floor(samples));
  if (count === 1 || !(fps > 0)) return [0];
  return Array.from({ length: count }, (_, s) => (shutter * ((s + 0.5) / count - 0.5)) / fps);
}

/** Element `index` (1-based) of the Halton sequence in `base`, in [0, 1). */
export function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** `count` sub-pixel jitters (Halton 2,3, centred); a single sample is not jittered. */
export function jitterOffsets(count: number): Array<readonly [number, number]> {
  const n = Math.max(1, Math.floor(count));
  if (n === 1) return [[0, 0]];
  return Array.from({ length: n }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5] as const);
}

/** Scene time of output time τ through the remap, clamped to the scene. */
export function sceneTimeAt(map: TimeMap, tau: number, duration: number): number {
  return Math.min(Math.max(0, sceneAt(map, tau)), duration);
}

/**
 * The sub-samples of one output frame at τ: `samples` shutter offsets (motion blur, R1) or, with `shutter` 0, all at
 * τ; each gets the next jitter so motion blur and anti-aliasing come from the same samples.
 */
export function frameSamples(map: TimeMap, duration: number, tau: number, fps: number, samples: number, shutter: number): FrameSample[] {
  const offsets = shutter > 0 ? shutterOffsets(samples, fps, shutter) : Array.from({ length: Math.max(1, Math.floor(samples)) }, () => 0);
  const jitters = jitterOffsets(offsets.length);
  return offsets.map((offset, i) => {
    const outTime = Math.max(0, tau + offset);
    return { outTime, sceneTime: sceneTimeAt(map, outTime, duration), jitter: jitters[i] ?? [0, 0] };
  });
}

/**
 * Scene times stepped before a render at scene time `t` (not including `t`): `seconds` back, on the `hz` grid (the
 * particle paths record on a 30 Hz grid), never before 0.
 */
export function prerollTimes(t: number, seconds: number, hz: number): number[] {
  if (!(hz > 0) || !(seconds > 0) || !(t > 0)) return [];
  const start = Math.max(0, t - seconds);
  const out: number[] = [];
  for (let k = Math.max(0, Math.ceil(start * hz - EPS)); k / hz < t - EPS; k++) out.push(k / hz);
  return out;
}

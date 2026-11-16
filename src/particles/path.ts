// Emitter paths (SPEC §22.1): where the emitter is (and how it is turned) at a scene time. Static and keyed world
// emitters have a pure path. Moving emitters (bone-attached, trails) are sampled at 30 Hz on a fixed frame grid from
// the posed scene; each particle's p0 is interpolated from the samples. The grid makes the samples the same whenever
// they are taken (poses are pure functions of t), so the image only depends on t once the window has been sampled.
import type { Vec3 } from './params.ts';

export type Quat = [number, number, number, number];

export interface PathFrame {
  position: Vec3;
  quaternion: Quat;
}

export type EmitterPath = (t: number, out: PathFrame) => PathFrame;

export const PATH_HZ = 30;

export const createFrame = (): PathFrame => ({ position: [0, 0, 0], quaternion: [0, 0, 0, 1] });

export function copyFrame(from: PathFrame, out: PathFrame): PathFrame {
  out.position[0] = from.position[0];
  out.position[1] = from.position[1];
  out.position[2] = from.position[2];
  out.quaternion[0] = from.quaternion[0];
  out.quaternion[1] = from.quaternion[1];
  out.quaternion[2] = from.quaternion[2];
  out.quaternion[3] = from.quaternion[3];
  return out;
}

export function staticPath(frame: PathFrame): EmitterPath {
  return (_t, out) => copyFrame(frame, out);
}

/** Linear position and normalized-lerp rotation (the shorter way). */
export function lerpFrame(a: PathFrame, b: PathFrame, f: number, out: PathFrame): PathFrame {
  for (let i = 0; i < 3; i++) out.position[i] = (a.position[i] ?? 0) + ((b.position[i] ?? 0) - (a.position[i] ?? 0)) * f;
  const qa = a.quaternion;
  const qb = b.quaternion;
  const sign = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1;
  let len = 0;
  for (let i = 0; i < 4; i++) {
    const v = (qa[i] ?? 0) + ((qb[i] ?? 0) * sign - (qa[i] ?? 0)) * f;
    out.quaternion[i] = v;
    len += v * v;
  }
  len = Math.sqrt(len) || 1;
  for (let i = 0; i < 4; i++) out.quaternion[i] = (out.quaternion[i] ?? 0) / len;
  return out;
}

const sameFrame = (a: PathFrame, b: PathFrame): boolean =>
  a.position.every((v, i) => Math.abs(v - (b.position[i] ?? 0)) < 1e-5) &&
  a.quaternion.every((v, i) => Math.abs(v - (b.quaternion[i] ?? 0)) < 1e-5);

/**
 * Samples of a moving emitter on the 30 Hz grid. `record` stores the frame of the grid index nearest to t; `at`
 * interpolates between grid samples, using the nearest recorded sample where a neighbour is missing.
 */
export class PathRecorder {
  private readonly samples = new Map<number, PathFrame>();
  private keys: number[] = [];
  /** Bumps whenever a sample is added or changed (the particle buffers rebuild then). */
  version = 0;

  get size(): number {
    return this.samples.size;
  }

  /** Records a frame at scene time t (snapped to the grid). True when it changed the path. */
  record(t: number, frame: PathFrame): boolean {
    const index = Math.round(t * PATH_HZ);
    const existing = this.samples.get(index);
    if (existing && sameFrame(existing, frame)) return false;
    if (!existing) {
      const at = this.lowerBound(index);
      this.keys.splice(at, 0, index);
    }
    this.samples.set(index, copyFrame(frame, createFrame()));
    this.version++;
    return true;
  }

  clear(): void {
    if (this.samples.size === 0) return;
    this.samples.clear();
    this.keys = [];
    this.version++;
  }

  /** The frame at t; false when nothing is recorded yet. */
  at(t: number, out: PathFrame): boolean {
    if (this.keys.length === 0) return false;
    const x = t * PATH_HZ;
    const i0 = Math.floor(x);
    const a = this.samples.get(i0);
    const b = this.samples.get(i0 + 1);
    if (a && b) {
      lerpFrame(a, b, x - i0, out);
      return true;
    }
    const near = this.nearest(x);
    if (near) copyFrame(near, out);
    return near !== undefined;
  }

  private lowerBound(index: number): number {
    let lo = 0;
    let hi = this.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.keys[mid] ?? 0) < index) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private nearest(x: number): PathFrame | undefined {
    const at = this.lowerBound(Math.ceil(x));
    const after = this.keys[at];
    const before = this.keys[at - 1];
    const pick = before === undefined ? after : after === undefined ? before : (x - before <= after - x ? before : after);
    return pick === undefined ? undefined : this.samples.get(pick);
  }
}

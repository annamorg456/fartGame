// Temporal easing of the corrections (SPEC §41, CLIP1): the per-frame corrections are spiky (on while a contact lasts,
// off around it), so every channel (the root move and each bone's rotation offset) is replaced by its eased envelope:
// at each frame the strongest nearby correction, weighted by a smoothstep that falls from 1 to 0 over `ease` seconds.
// The correction is fully there during the contact and eases in before and out after it (no popping), then the caps
// apply (10 cm root, 25° per joint). Pure.
import { MAX_JOINT_ANGLE } from './limbIk.ts';
import type { Vec3 } from './proxies.ts';
import { type FrameCorrection, MAX_ROOT } from './solve.ts';

/** Ease-in/out time around a contact (s). */
export const EASE_TIME = 0.3;

const len = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
const smoothstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** The eased envelope of one channel (frames `dt` apart). */
export function easeChannel(values: readonly Vec3[], dt: number, ease = EASE_TIME): Vec3[] {
  const n = values.length;
  const w = Math.max(1, Math.round(ease / Math.max(1e-6, dt)));
  const mags = values.map(len);
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    let best: Vec3 = [0, 0, 0];
    let bestMag = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) {
      const m = mags[j] ?? 0;
      if (m <= bestMag) continue;
      const k = smoothstep(1 - Math.abs(i - j) / w);
      if (m * k <= bestMag) continue;
      const v = values[j] ?? [0, 0, 0];
      best = [v[0] * k, v[1] * k, v[2] * k];
      bestMag = m * k;
    }
    out.push(best);
  }
  return out;
}

const cap = (v: Vec3, max: number): Vec3 => {
  const l = len(v);
  return l > max ? [v[0] * (max / l), v[1] * (max / l), v[2] * (max / l)] : v;
};

/** Eases every channel of a run of per-frame corrections and applies the caps. */
export function smoothCorrections(frames: readonly FrameCorrection[], dt: number, ease = EASE_TIME): FrameCorrection[] {
  const bones = new Set<string>();
  for (const f of frames) for (const b of Object.keys(f.bones)) bones.add(b);
  const root = easeChannel(frames.map((f) => f.root), dt, ease).map((v) => cap(v, MAX_ROOT));
  const channels = new Map<string, Vec3[]>();
  for (const bone of bones) {
    channels.set(bone, easeChannel(frames.map((f) => f.bones[bone] ?? [0, 0, 0]), dt, ease).map((v) => cap(v, MAX_JOINT_ANGLE)));
  }
  return frames.map((_, i) => {
    const out: FrameCorrection = { root: root[i] ?? [0, 0, 0], bones: {} };
    for (const [bone, list] of channels) {
      const v = list[i];
      if (v && len(v) > 1e-7) out.bones[bone] = v;
    }
    return out;
  });
}

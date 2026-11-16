// The "Contact fix" layer (SPEC §41, CLIP1): Fix clipping's corrections stored as keys on the character's timeline
// (`timeline.tracks[id].contactFix`), so scrubbing and rendering replay them exactly. Each key holds the pelvis move
// (world, m) and per-bone rotation offsets (rotation vectors in the parent's space, radians); a missing channel is zero.
// The layer can be switched off, scaled (strength) and removed; Re-run replaces the keys inside the range it covers.
// Keys come from the smoothed per-frame corrections, simplified so linear interpolation stays within 2 mm and 0.25°.
// Pure.
import type { Vec3 } from './proxies.ts';
import type { FrameCorrection } from './solve.ts';

export interface ContactFixKey {
  t: number;
  root?: Vec3;
  bones?: Record<string, Vec3>;
}

/** A contact the fix could not solve, as listed in the Contacts group. */
export interface ContactIssue {
  start: number;
  end: number;
  /** "Mateo's right hand into Couch · 4 cm" style text, without the time. */
  text: string;
  reason: string;
}

export interface ContactFixLayer {
  enabled: boolean;
  /** 0–1: scales every correction. */
  strength: number;
  /** The scene-time range the last run covered. */
  range: [number, number];
  keys: ContactFixKey[];
  unresolved: ContactIssue[];
}

export const ROOT_TOLERANCE = 0.002;
export const ANGLE_TOLERANCE = (0.25 * Math.PI) / 180;
const MAX_ISSUES = 200;

const r4 = (v: number): number => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
};
const roundVec = (v: Vec3): Vec3 => [r4(v[0]), r4(v[1]), r4(v[2])];
const isZero = (v: Vec3 | undefined): boolean => !v || (Math.abs(v[0]) < 1e-5 && Math.abs(v[1]) < 1e-5 && Math.abs(v[2]) < 1e-5);
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const ZERO: Vec3 = [0, 0, 0];

/** How far a frame is from the line between two others, normalized by the tolerances (> 1 = keep it). */
function deviation(f: FrameCorrection, a: FrameCorrection, b: FrameCorrection, u: number, bones: readonly string[]): number {
  let worst = dist(f.root, lerp(a.root, b.root, u)) / ROOT_TOLERANCE;
  for (const bone of bones) {
    const e = dist(f.bones[bone] ?? ZERO, lerp(a.bones[bone] ?? ZERO, b.bones[bone] ?? ZERO, u)) / ANGLE_TOLERANCE;
    if (e > worst) worst = e;
  }
  return worst;
}

function toKey(t: number, f: FrameCorrection): ContactFixKey {
  const key: ContactFixKey = { t: Math.round(t * 1e6) / 1e6 };
  if (!isZero(f.root)) key.root = roundVec(f.root);
  const bones = Object.entries(f.bones).filter(([, v]) => !isZero(v));
  if (bones.length) key.bones = Object.fromEntries(bones.map(([b, v]) => [b, roundVec(v)]));
  return key;
}

const empty = (f: FrameCorrection): boolean => isZero(f.root) && Object.values(f.bones).every((v) => isZero(v));

/**
 * Keys from smoothed per-frame corrections at `times` (Douglas–Peucker per run of non-zero frames, with the zero
 * frame on each side kept so the layer eases back to nothing).
 */
export function keysFromFrames(times: readonly number[], frames: readonly FrameCorrection[]): ContactFixKey[] {
  const n = Math.min(times.length, frames.length);
  const bones = [...new Set(frames.flatMap((f) => Object.keys(f.bones)))];
  const keep = new Set<number>();
  const simplify = (i0: number, i1: number): void => {
    if (i1 <= i0 + 1) return;
    const a = frames[i0];
    const b = frames[i1];
    const t0 = times[i0] ?? 0;
    const t1 = times[i1] ?? 0;
    if (!a || !b) return;
    let worst = 1;
    let at = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const f = frames[i];
      if (!f) continue;
      const u = t1 > t0 ? ((times[i] ?? 0) - t0) / (t1 - t0) : 0;
      const e = deviation(f, a, b, u, bones);
      if (e > worst) {
        worst = e;
        at = i;
      }
    }
    if (at < 0) return;
    keep.add(at);
    simplify(i0, at);
    simplify(at, i1);
  };
  let i = 0;
  while (i < n) {
    if (empty(frames[i] as FrameCorrection)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && !empty(frames[j + 1] as FrameCorrection)) j++;
    const lo = Math.max(0, i - 1);
    const hi = Math.min(n - 1, j + 1);
    keep.add(lo);
    keep.add(hi);
    keep.add(i);
    keep.add(j);
    simplify(i, j);
    i = j + 1;
  }
  return [...keep].sort((x, y) => x - y).map((k) => toKey(times[k] ?? 0, frames[k] as FrameCorrection));
}

export interface SampledFix {
  root: Vec3;
  bones: Record<string, Vec3>;
}

/** The layer's correction at scene time t (linear between keys, zero outside them), times its strength. */
export function sampleContactFix(layer: ContactFixLayer, t: number): SampledFix | null {
  if (!layer.enabled || layer.strength <= 0) return null;
  const keys = layer.keys;
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last || t < first.t || t > last.t) return null;
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((keys[mid]?.t ?? 0) <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo] as ContactFixKey;
  const b = keys[hi] as ContactFixKey;
  const u = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  const s = layer.strength;
  const mix = (x: Vec3 | undefined, y: Vec3 | undefined): Vec3 => {
    const v = lerp(x ?? ZERO, y ?? ZERO, u);
    return [v[0] * s, v[1] * s, v[2] * s];
  };
  const bones: Record<string, Vec3> = {};
  for (const bone of new Set([...Object.keys(a.bones ?? {}), ...Object.keys(b.bones ?? {})])) {
    const v = mix(a.bones?.[bone], b.bones?.[bone]);
    if (!isZero(v)) bones[bone] = v;
  }
  const root = mix(a.root, b.root);
  if (isZero(root) && Object.keys(bones).length === 0) return null;
  return { root, bones };
}

/**
 * A new run over `range` merged into an existing layer: keys inside the range are replaced, keys outside it stay;
 * issues likewise. Settings (on/off, strength) are kept.
 */
export function mergeRun(old: ContactFixLayer | undefined, keys: readonly ContactFixKey[], issues: readonly ContactIssue[], range: [number, number]): ContactFixLayer {
  const [a, b] = range;
  const outside = (t: number): boolean => t < a - 1e-6 || t > b + 1e-6;
  const kept = (old?.keys ?? []).filter((k) => outside(k.t));
  const keptIssues = (old?.unresolved ?? []).filter((i) => i.end < a - 1e-6 || i.start > b + 1e-6);
  const range2: [number, number] = old ? [Math.min(old.range[0], a), Math.max(old.range[1], b)] : [a, b];
  return {
    enabled: old?.enabled ?? true,
    strength: old?.strength ?? 1,
    range: range2,
    keys: [...kept, ...keys].sort((x, y) => x.t - y.t),
    unresolved: [...keptIssues, ...issues].sort((x, y) => x.start - y.start).slice(0, MAX_ISSUES),
  };
}

/** A clean copy (finite numbers, strength in 0–1, sorted keys), or null when nothing is left. */
export function cleanLayer(layer: ContactFixLayer): ContactFixLayer {
  const fin = (v: number): number => (Number.isFinite(v) ? v : 0);
  const vec = (v: Vec3): Vec3 => [fin(v[0]), fin(v[1]), fin(v[2])];
  return {
    enabled: !!layer.enabled,
    strength: Math.min(1, Math.max(0, fin(layer.strength))),
    range: [Math.max(0, fin(layer.range[0])), Math.max(0, fin(layer.range[1]))],
    keys: layer.keys
      .filter((k) => Number.isFinite(k.t) && k.t >= 0)
      .map((k) => {
        const out: ContactFixKey = { t: k.t };
        if (k.root) out.root = vec(k.root);
        if (k.bones) out.bones = Object.fromEntries(Object.entries(k.bones).map(([n, v]) => [n, vec(v)]));
        return out;
      })
      .sort((x, y) => x.t - y.t),
    unresolved: layer.unresolved.slice(0, MAX_ISSUES).map((i) => ({ ...i })),
  };
}

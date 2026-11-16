// Automatic foley (SPEC §43.10, QR10): sound events derived from the motion, a pure function of what the app reads
// from the document (so scrubbing, playback and renders agree):
//   - footsteps where a foot lands (QR2's foot plan: a lock that starts after the foot was free or stepping), louder
//     with the walking speed, on the surface under the foot (a rug, else the room's floor), shod or barefoot;
//   - furniture: a couch or chair creaks, a bed's springs squeak, a beanbag's beads rustle when someone sits, lies,
//     lands on, gets off or shifts on it; a hollow box thumps when someone climbs in or out;
//   - cloth rustle on big moves (posture changes, attachment changes), merged when close together;
//   - blanket rustle for bed actions and blanket changes;
//   - landing thuds when a stack member lands (a fall of a collapse, a hop off or onto the stack).
// The sounds themselves are procedural (library.ts); foleyClips() turns the events into transient Audio clips.
import type { AudioClip } from '../../animation/timeline/model.ts';
import type { FootPlan, FootSegment } from '../../animation/feet/plan.ts';
import type { RootPathFn } from '../../animation/feet/walk.ts';
import { foleySource, recordedFoleySource } from './library.ts';
import type { RecordingLibrary } from '../bases/catalog.ts';
import type { FoleyCategory, ResolvedFoley } from './settings.ts';
import { type FloorSurface, type SurfaceMap, surfaceAt } from './surfaces.ts';

type Id = string;
type Vec3 = [number, number, number];

export type FoleyKind = 'step' | 'cloth' | 'creak' | 'squeak' | 'beanbag' | 'blanket' | 'thump' | 'thud';
export const FOLEY_KIND_CATEGORY: Readonly<Record<FoleyKind, FoleyCategory>> = {
  step: 'footsteps', cloth: 'cloth', creak: 'furniture', squeak: 'furniture', beanbag: 'furniture', blanket: 'blanket',
  thump: 'impacts', thud: 'impacts',
};

/** What a character sits, lies or stands on (from the target prop's tags). */
export type SeatKind = 'couch' | 'chair' | 'bed' | 'beanbag' | 'box' | 'crate' | 'floor' | 'character' | 'other';

export interface FoleyEvent {
  /** Stable id (entity, kind and order), used by the derived clip id. */
  id: string;
  entityId: Id;
  kind: FoleyKind;
  t: number;
  /** World position of the sound (the foot, the seat, the hips). */
  position: Vec3;
  /** Loudness 0–1.5 before the category volume. */
  size: number;
  seed: number;
  /** Steps: the surface; furniture and impacts: the seat kind. */
  surface?: FloorSurface;
  seat?: SeatKind;
  /** Steps: shoes on (a heel click) or barefoot (a soft pat). */
  shod?: boolean;
  /** Seconds the sound lasts (rustles; absent = the preset's length). */
  length?: number;
}

/** A foot landing (from the foot plan). */
export interface Footfall {
  t: number;
  side: 'l' | 'r';
  x: number;
  z: number;
  /** Root speed there (m/s). */
  speed: number;
}

/** An attachment change: sitting down, lying down, standing on, getting off, or shifting while seated. */
export interface SeatChange {
  t: number;
  action: 'sit' | 'lie' | 'stand-on' | 'leave' | 'shift';
  seat: SeatKind;
  position: Vec3;
}

export interface CharacterFoley {
  id: Id;
  seed: number;
  /** Body size (1 = 1.7 m): bigger bodies step and land louder. */
  scale: number;
  shod: boolean;
  footfalls: readonly Footfall[];
  seats: readonly SeatChange[];
  /** Big moves (posture or attachment changes): cloth rustle, size 0–1. */
  moves: ReadonlyArray<{ t: number; size: number; position: Vec3 }>;
  /** Bed actions and blanket changes: blanket rustle over `length` seconds. */
  blanket: ReadonlyArray<{ t: number; length: number; size: number; position: Vec3 }>;
  /** Landings (stack falls and hops): a body thud. */
  landings: ReadonlyArray<{ t: number; size: number; position: Vec3 }>;
  /** Stand on a bed: steps there sound on the mattress. */
  standOnBed?: ReadonlyArray<[number, number]>;
}

export interface FoleyInput {
  characters: readonly CharacterFoley[];
  surfaces: SurfaceMap;
  /** Scene length: nothing is derived past it. */
  end: number;
}

/** Footsteps closer together than this on one foot are one step. */
export const STEP_MIN_GAP = 0.12;
/** Cloth rustles closer together than this on one character merge (the bigger one stays). */
export const CLOTH_MERGE = 0.35;
/** A lock this close to the plan's start is where the foot already stood, not a landing. */
const START_EPS = 0.05;

/** 32-bit FNV-1a of a string (stable seeds per entity and event). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const isLanding = (prev: FootSegment | undefined, seg: FootSegment, start: number): boolean =>
  seg.kind === 'lock' && seg.t0 > start + START_EPS && (!prev || prev.kind !== 'lock');

/** Root speed (m/s) at t from the path (central difference over 0.2 s). */
export function pathSpeed(path: RootPathFn, t: number): number {
  const a = path(t - 0.1);
  const b = path(t + 0.1);
  return Math.hypot(b.x - a.x, b.z - a.z) / 0.2;
}

/**
 * Where the feet land in a foot plan: every lock that starts after the foot was free or stepping (a walk's heel
 * strike, a step on the spot), not the locks the plan starts with. Sorted by time.
 */
export function footfalls(plan: FootPlan, start: number, path?: RootPathFn): Footfall[] {
  const out: Footfall[] = [];
  for (const side of ['l', 'r'] as const) {
    const segs = plan[side];
    let last = -Infinity;
    segs.forEach((seg, i) => {
      if (!isLanding(segs[i - 1], seg, start) || seg.kind !== 'lock') return;
      if (seg.t0 - last < STEP_MIN_GAP) return;
      last = seg.t0;
      out.push({ t: seg.t0, side, x: seg.pose.x, z: seg.pose.z, speed: path ? pathSpeed(path, seg.t0) : 0 });
    });
  }
  return out.sort((a, b) => a.t - b.t || a.side.localeCompare(b.side));
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Loudness of a step: soft on the spot, fuller at a brisk walk; bigger bodies a little louder. */
export function stepSize(speed: number, scale: number): number {
  const base = speed < 0.08 ? 0.35 : 0.5 + 0.45 * clamp(speed / 1.4, 0, 1);
  return clamp(base * Math.sqrt(clamp(scale, 0.6, 1.4)), 0.2, 1.2);
}

/** The furniture sound of a seat change (kind and loudness), or null when the seat makes none. */
export function seatSound(change: Pick<SeatChange, 'action' | 'seat'>): { kind: FoleyKind; size: number } | null {
  const k: Partial<Record<SeatKind, FoleyKind>> = { couch: 'creak', chair: 'creak', bed: 'squeak', beanbag: 'beanbag', box: 'thump', crate: 'thump' };
  const kind = k[change.seat];
  if (!kind) return null;
  const size: Record<SeatChange['action'], number> = { sit: 1, lie: 0.85, 'stand-on': 0.9, leave: 0.5, shift: 0.4 };
  const scaled = change.seat === 'chair' ? 0.7 : 1;
  return { kind, size: size[change.action] * scaled };
}

const inRanges = (ranges: ReadonlyArray<[number, number]> | undefined, t: number): boolean =>
  !!ranges?.some(([a, b]) => t >= a - 1e-6 && t < b);

/** Every foley event of a scene, sorted by time (then id). */
export function extractFoley(input: FoleyInput): FoleyEvent[] {
  const out: FoleyEvent[] = [];
  const within = (t: number): boolean => t >= 0 && t < input.end;
  for (const c of input.characters) {
    const base = hashString(c.id) ^ (c.seed >>> 0);
    let n = 0;
    const add = (e: Omit<FoleyEvent, 'id' | 'entityId' | 'seed'>): void => {
      if (!within(e.t) || e.size <= 0) return;
      const i = n++;
      out.push({ ...e, id: `${c.id}:${e.kind}:${i}`, entityId: c.id, seed: (base + Math.imul(i + 1, 7919)) >>> 0 });
    };
    for (const f of c.footfalls) {
      const surface = inRanges(c.standOnBed, f.t) ? 'bed' : surfaceAt(input.surfaces, f.x, f.z);
      add({ kind: 'step', t: f.t, position: [f.x, 0, f.z], size: stepSize(f.speed, c.scale), surface, shod: c.shod });
    }
    for (const s of c.seats) {
      const sound = seatSound(s);
      if (sound) add({ kind: sound.kind, t: s.t, position: s.position, size: sound.size * clamp(Math.sqrt(c.scale), 0.8, 1.2), seat: s.seat });
      if (s.action === 'stand-on' && s.seat === 'bed') add({ kind: 'step', t: s.t + 0.05, position: s.position, size: 0.6, surface: 'bed', shod: c.shod });
    }
    // Cloth: merge rustles closer than CLOTH_MERGE (the bigger one stays, at its own time).
    const moves = [...c.moves].sort((a, b) => a.t - b.t);
    const merged: Array<{ t: number; size: number; position: Vec3 }> = [];
    for (const m of moves) {
      const prev = merged[merged.length - 1];
      if (prev && m.t - prev.t < CLOTH_MERGE) {
        if (m.size > prev.size) merged[merged.length - 1] = m;
        continue;
      }
      merged.push(m);
    }
    for (const m of merged) add({ kind: 'cloth', t: m.t, position: m.position, size: clamp(m.size, 0, 1) });
    for (const b of c.blanket) add({ kind: 'blanket', t: b.t, position: b.position, size: clamp(b.size, 0, 1), length: clamp(b.length, 0.4, 2) });
    for (const l of c.landings) add({ kind: 'thud', t: l.t, position: l.position, size: clamp(l.size * Math.sqrt(c.scale), 0, 1.5) });
  }
  return out.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}

/** The derived clip id of a foley event (transient, never stored on the Audio row). */
export const foleyClipId = (eventId: string): string => `derived:foley:${eventId}`;
export const isFoleyClipId = (clipId: string): boolean => clipId.startsWith('derived:foley:');
/** The event id of a derived foley clip id (or null). */
export const foleyEventIdOf = (clipId: string): string | null => (isFoleyClipId(clipId) ? clipId.slice('derived:foley:'.length) : null);

/** The transient Audio clips of foley events at the settings' category volumes (none when foley is off). */
export function foleyClips(events: readonly FoleyEvent[], settings: ResolvedFoley, lib: RecordingLibrary | null = null): AudioClip[] {
  if (!settings.enabled) return [];
  const out: AudioClip[] = [];
  for (const e of events) {
    const volume = clamp(e.size * settings.volumes[FOLEY_KIND_CATEGORY[e.kind]], 0, 2);
    if (volume <= 1e-3) continue;
    // Follow-up #38: a recorded take when the sound library has the event's category.
    const source = recordedFoleySource(e, lib) ?? foleySource(e);
    out.push({
      id: foleyClipId(e.id), source, start: Math.max(0, e.t), trimIn: 0, trimOut: 0, volume: Math.round(volume * 1000) / 1000,
      fadeIn: 0, fadeOut: 0, timeBase: 'scene', soundId: source.preset,
    });
  }
  return out;
}

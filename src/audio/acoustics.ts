// Room acoustics (SPEC §43.10, QR10): every placed sound gets the room's reverb, from the room's size and finishes
// (Sabine: RT60 = 0.161 V / A, with A the absorption of the floor, walls, ceiling, the soft furniture and the people),
// so an empty concrete room rings and a furnished bedroom stays dry. Sounds inside a hollow box or under a blanket
// come out quieter, muffled (a low-pass) and with less room. In renders, sounds pan and fade with the rendering
// camera (equal-power pan from the side angle, inverse-distance attenuation past REF_DISTANCE).
// Pure: the reverb is a seeded synthetic impulse response (exponentially decaying stereo noise whose highs die
// faster, early reflections from the room's walls), the mixer convolves with it.
import { OnePole, Rng } from './dsp.ts';
import type { FloorSurface } from './foley/surfaces.ts';

type Vec3 = [number, number, number];

export type WallKind = 'paint' | 'wallpaper' | 'tiles' | 'brick' | 'wood' | 'concrete';

/** The acoustic kind of a wall finish (SCN1 wall textures by id; plain paint without one). */
export function wallKindOf(wallpaperId: string | null | undefined): WallKind {
  const id = (wallpaperId ?? '').toLowerCase();
  if (!id) return 'paint';
  if (id.includes('tile')) return 'tiles';
  if (id.includes('brick')) return 'brick';
  if (id.includes('concrete') || id.includes('plaster_raw')) return 'concrete';
  if (id.includes('wood') || id.includes('panel') || id.includes('plank')) return 'wood';
  return 'wallpaper';
}

/** Absorption coefficients (mid band, about 500–1000 Hz). */
export const FLOOR_ABSORPTION: Readonly<Record<FloorSurface, number>> = {
  wood: 0.08, carpet: 0.35, tiles: 0.02, concrete: 0.02, rug: 0.3, bed: 0.5,
};
export const WALL_ABSORPTION: Readonly<Record<WallKind, number>> = {
  paint: 0.06, wallpaper: 0.08, tiles: 0.02, brick: 0.04, wood: 0.1, concrete: 0.02,
};
const CEILING_ABSORPTION = 0.05;
/** Doors, windows and leaks (sabins, m²): even a bare room is not perfectly closed. */
const LEAKS = 0.8;
/** One person (sabins). */
export const PERSON_ABSORPTION = 0.45;
/** Reverb time limits (s): very dry rooms still have a little air, and the ring stays usable. */
export const RT60_RANGE = [0.15, 3] as const;

/**
 * Absorption of a furniture item (sabins) by its manifest tags (and size for rugs): beds, couches and curtains soak
 * up the most; hard items count a little (diffusion).
 */
export function furnitureAbsorption(tags: readonly string[], dimensions?: readonly number[]): number {
  const has = (t: string): boolean => tags.includes(t);
  if (has('rug')) return Math.max(0.3, (dimensions?.[0] ?? 1.5) * (dimensions?.[2] ?? 1) * 0.3);
  if (has('bed')) return 3.2;
  if (has('couch') || has('sofa')) return 2.6;
  if (has('curtain')) return 1.6;
  if (has('bean bag')) return 1;
  if (has('pillow')) return 0.4;
  if (has('textile') || has('bathtub')) return 0.5;
  if (has('wardrobe') || has('shelf') || has('shelves') || has('books') || has('storage')) return 0.4;
  if (has('seat') || has('chair')) return 0.3;
  if (has('hollow')) return 0.15;
  return 0.1;
}

export interface RoomShape {
  width: number;
  depth: number;
  height: number;
  floor: FloorSurface;
  /** One kind per wall (any count; averaged). */
  walls: readonly WallKind[];
  /** Furniture absorption (sabins). */
  furniture: number;
  people: number;
}

export interface Acoustics {
  /** Reverb time (s, 60 dB). */
  rt60: number;
  /** Room volume (m³) and total absorption (sabins). */
  volume: number;
  absorption: number;
  /** Delay before the diffuse tail (s): the mean free path over the speed of sound. */
  predelay: number;
  /** Cutoff (Hz) the tail starts from: soft rooms are darker. */
  damping: number;
  /** Reverb level (0–0.5): how much of the room you hear. */
  wet: number;
  /** First-order reflections (s after the direct sound). */
  early: number[];
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const SPEED_OF_SOUND = 343;

/** The acoustics of a room (pure; Sabine's formula). */
export function roomAcoustics(r: RoomShape): Acoustics {
  const w = clamp(r.width, 0.5, 40);
  const d = clamp(r.depth, 0.5, 40);
  const h = clamp(r.height, 1.5, 10);
  const volume = w * d * h;
  const floorArea = w * d;
  const wallArea = 2 * (w + d) * h;
  const wallAlpha = r.walls.length ? r.walls.reduce((s, k) => s + WALL_ABSORPTION[k], 0) / r.walls.length : WALL_ABSORPTION.paint;
  const absorption = floorArea * FLOOR_ABSORPTION[r.floor] + floorArea * CEILING_ABSORPTION + wallArea * wallAlpha
    + Math.max(0, r.furniture) + Math.max(0, r.people) * PERSON_ABSORPTION + LEAKS;
  const rt60 = clamp((0.161 * volume) / absorption, RT60_RANGE[0], RT60_RANGE[1]);
  const surface = 2 * floorArea + wallArea;
  const predelay = clamp((4 * volume) / surface / SPEED_OF_SOUND, 0.004, 0.04);
  const meanAlpha = absorption / surface;
  const damping = clamp(12000 * Math.exp(-meanAlpha * 6), 2500, 12000);
  const wet = clamp(0.06 + 0.2 * Math.log2(1 + rt60), 0.05, 0.5);
  const early = [h * 0.55, h * 0.45, w / 2, d / 2, Math.hypot(w, d) / 2]
    .map((dist) => (2 * dist) / SPEED_OF_SOUND)
    .sort((a, b) => a - b);
  return { rt60, volume, absorption, predelay, damping, wet, early };
}

/** Seconds of the impulse response of a room (the tail down by 60 dB, at most 4 s). */
export const irSeconds = (a: Pick<Acoustics, 'rt60' | 'predelay'>): number => Math.min(4, a.rt60 * 1.2 + a.predelay);

/**
 * A stereo impulse response of the room (two decorrelated channels), unit energy per channel times `wet`. Same
 * acoustics and seed, same samples.
 */
export function impulseResponse(a: Acoustics, seed: number, sampleRate: number): [Float32Array, Float32Array] {
  const n = Math.max(1, Math.round(irSeconds(a) * sampleRate));
  const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  const pre = Math.round(a.predelay * sampleRate);
  const fade = Math.round(0.005 * sampleRate);
  out.forEach((ch, c) => {
    const rng = new Rng((seed >>> 0) + c * 7919);
    const lp = new OnePole(a.damping, sampleRate);
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sampleRate;
      if ((i - pre) % 64 === 0) lp.set(Math.max(250, a.damping * Math.exp(-t / Math.max(0.05, a.rt60 * 0.45))));
      const env = Math.exp((-6.91 * t) / a.rt60) * Math.min(1, (i - pre) / Math.max(1, fade));
      ch[i] = lp.process(rng.signed()) * env;
    }
    // Early reflections: a few discrete echoes, a little apart per channel (width).
    a.early.forEach((delay, k) => {
      const at = Math.round((delay + (c ? 0.0003 : -0.0003) * (k + 1)) * sampleRate);
      if (at > 0 && at < n) ch[at] = (ch[at] ?? 0) + (k % 2 ? -1 : 1) * 0.5 * 0.75 ** k;
    });
    let energy = 0;
    for (let i = 0; i < n; i++) energy += ch[i]! * ch[i]!;
    const k = energy > 1e-12 ? a.wet / Math.sqrt(energy) : 0;
    for (let i = 0; i < n; i++) ch[i] = ch[i]! * k;
  });
  return out;
}

/** Cache key of an impulse response (the samples depend on nothing else). */
export const acousticsKey = (a: Acoustics, seed: number): string =>
  `${a.rt60.toFixed(3)}:${a.predelay.toFixed(4)}:${Math.round(a.damping)}:${a.wet.toFixed(3)}:${a.early.map((e) => e.toFixed(4)).join(',')}:${seed}`;

/** Where a sound comes from: open air, inside a hollow box, under a blanket. */
export type Enclosure = 'open' | 'box' | 'blanket';
export const ENCLOSURES: Readonly<Record<Enclosure, { gain: number; cutoff: number; send: number }>> = {
  open: { gain: 1, cutoff: 0, send: 1 },
  box: { gain: 0.55, cutoff: 900, send: 0.35 },
  blanket: { gain: 0.65, cutoff: 1400, send: 0.5 },
};

/** The rendering camera (looks down its local −Z, +X to the right). */
export interface Listener {
  position: Vec3;
  /** Quaternion [x, y, z, w]. */
  quaternion: [number, number, number, number];
}

/** Within this distance (m) a sound plays at full level; past it −6 dB per doubling. */
export const REF_DISTANCE = 1.5;
/** The quietest a far sound gets. */
export const MIN_DISTANCE_GAIN = 0.2;
/** Pan never goes fully to one side. */
export const PAN_WIDTH = 0.85;

/** Rotates v by the inverse of q (world → camera space). */
function inverseRotate(q: Listener['quaternion'], v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const [ix, iy, iz] = [-x, -y, -z];
  // t = 2 · cross(q.xyz, v); v' = v + w · t + cross(q.xyz, t), with q conjugated.
  const tx = 2 * (iy * v[2] - iz * v[1]);
  const ty = 2 * (iz * v[0] - ix * v[2]);
  const tz = 2 * (ix * v[1] - iy * v[0]);
  return [v[0] + w * tx + (iy * tz - iz * ty), v[1] + w * ty + (iz * tx - ix * tz), v[2] + w * tz + (ix * ty - iy * tx)];
}

/** Pan (−1 left … 1 right) and distance gain of a sound at `source` heard from the camera. */
export function listenerPlacement(source: Vec3, l: Listener): { pan: number; gain: number; distance: number } {
  const rel: Vec3 = [source[0] - l.position[0], source[1] - l.position[1], source[2] - l.position[2]];
  const local = inverseRotate(l.quaternion, rel);
  const distance = Math.hypot(local[0], local[1], local[2]);
  const gain = clamp(REF_DISTANCE / Math.max(distance, REF_DISTANCE), MIN_DISTANCE_GAIN, 1);
  const pan = clamp(local[0] / Math.max(distance, 0.3), -1, 1) * PAN_WIDTH;
  return { pan, gain, distance };
}

/** Equal-power gains [left, right] of a pan (−1 … 1). */
export function panGains(pan: number): [number, number] {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/** How one clip sounds in the room: direct gain and pan, a muffling low-pass (0 = none), the reverb send and room. */
export interface ItemSpace {
  gain: number;
  pan: number;
  cutoff: number;
  send: number;
  /** The reverb (room or room of a house) it sends to. */
  room?: string;
}

export function itemSpace(o: { enclosure: Enclosure; placement?: { pan: number; gain: number } | null; reverb: number; room?: string }): ItemSpace {
  const e = ENCLOSURES[o.enclosure];
  const space: ItemSpace = {
    gain: e.gain * (o.placement?.gain ?? 1),
    pan: o.placement?.pan ?? 0,
    cutoff: e.cutoff,
    send: o.room === undefined ? 0 : e.gain * e.send * clamp(o.reverb, 0, 2),
  };
  if (o.room !== undefined) space.room = o.room;
  return space;
}

/** True when a space changes nothing (no gain, pan, muffle or reverb): the clip plays as before. */
export const isNeutralSpace = (s: ItemSpace): boolean => Math.abs(s.gain - 1) < 1e-6 && Math.abs(s.pan) < 1e-6 && s.cutoff <= 0 && s.send <= 0;

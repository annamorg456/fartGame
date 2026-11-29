// The lean runtime's asset loading (docs/EFFICIENCY_PLAN.md §4.4): public/game/pack.json (written by
// `npm run pipeline -- game-pack`), GLBs with meshopt geometry and KTX2 textures (BC blocks: no transcoder; zstd is
// unpacked by three's KTX2Loader), one load per URL. Plain three.js, no React.
import type { Texture, WebGLRenderer } from 'three';
import type { NavInput } from '../core/nav.ts';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { unzip } from './unzip.ts';

export const GAME_BASE = `${import.meta.env.BASE_URL}game/`;

export interface RoomPack {
  glb: string;
  rect: [number, number, number, number];
  lightmap?: string;
  lightScale?: number;
  lightMean?: number;
  drawCalls?: number;
  probe?: { at: [number, number, number]; sh: number[] };
  /** W1: the storey (0 the ground floor, 1 the upper floor); absent = 0. */
  level?: number;
}

/** W1: a storey of the baked house: its floor height, walking grid and window views. */
export interface LevelPack {
  level: number;
  y: number;
  nav: NavInput | null;
  /** The window views' GLB (one plane per side), or null. */
  backdrops: string | null;
  backdropMaps: Record<string, string>;
}

export interface HousePack {
  rooms: Record<string, RoomPack>;
  backdrops?: string;
  movable?: { glb?: string; pieces: Array<{ name: string; position: number[]; rotationDeg: number[] }> };
  sun: { dirDeg: [number, number]; intensity: number; kelvin: number };
  /** The ground floor's window views (also levels[0]). */
  backdropMaps?: Record<string, string>;
  /** The ground floor's walking grid (also levels[0]). */
  nav?: NavInput | null;
  /** W1: every storey (absent: a one-storey bake, the fields above). */
  levels?: LevelPack[];
  /** Other periods' light on the same rooms (game-pack house --periods: lightmaps and probes on the day's lightmap UVs). */
  periods?: Record<string, { rooms: Record<string, Pick<RoomPack, 'lightmap' | 'lightScale' | 'lightMean' | 'probe'>> }>;
}

export interface CharPart {
  glb: string;
  hiddenCells: number[];
  tinted?: boolean;
}

export interface GirlPack {
  sex: 'female';
  scale: number;
  lift: number;
  expressions: string[];
  skin: string;
  eyes: string;
  cards: string;
  clothes: Record<string, CharPart>;
}

export interface HimPack {
  sex: 'male';
  expressions: string[];
  variants: Record<string, { scale: number; lift: number; skin: string; eyes: string }>;
  cards: Record<string, string>;
  clothes: Record<string, CharPart>;
}

export interface AnimPack {
  /** Clip sets by name: a GLB of AnimationClips (bone tracks) and their metadata. */
  sets: Record<string, { glb: string; clips: Record<string, ClipMeta> }>;
}

export interface ClipMeta {
  duration: number;
  loop?: boolean;
  /** Walk clips: metres per second at speed 1 (feet planted). */
  speed?: number;
  /** Beat libraries: the timed events of a beat (fart, sniff, faces, sounds, camera cuts). */
  events?: Array<{ t: number; kind: string; [key: string]: unknown }>;
  /** Session beats: her fart kind, his answer, when the fart comes and when the smell reaches him (s into the part). */
  kind?: string;
  answer?: string;
  fartAt?: number;
  reachAt?: number;
  /** The tap-out beat: the cut to his face and her smirk. */
  faintCutAt?: number;
  smirkAt?: number;
  [key: string]: unknown;
}

export interface SoundPack {
  files: Record<string, string[]>;
}

export interface GamePack {
  version: number;
  house?: Record<string, HousePack>;
  /** E2A: every girl (Sophie, Kiki, Elena, Maya, the sister) by id, and him. */
  chars?: { sophie?: GirlPack; him?: HimPack } & Partial<Record<'chiara' | 'kiki' | 'elena' | 'maya', GirlPack>>;
  anims?: Record<string, unknown>;
  sounds?: Record<string, string[]>;
  cameras?: Record<string, unknown>;
}

let pack: Promise<GamePack> | null = null;

export function loadPack(): Promise<GamePack> {
  pack ??= fetch(`${GAME_BASE}pack.json`).then(async (r) => {
    if (!r.ok) throw new Error(`The game's baked assets are missing (pack.json: HTTP ${r.status}). Run npm run pipeline -- game-pack.`);
    return JSON.parse(new TextDecoder().decode(await unzip(await r.arrayBuffer()))) as GamePack;
  });
  return pack;
}

let gltf: GLTFLoader | null = null;
let ktx2: KTX2Loader | null = null;
const glbs = new Map<string, Promise<GLTF>>();
/** Bytes fetched so far (the loading screen's progress and the perf gate). */
export const loadStats = { files: 0, bytes: 0, pending: 0 };

/** The loaders, set up once with the renderer (KTX2 needs to know the GPU's formats). */
export function initLoaders(renderer: WebGLRenderer): void {
  if (gltf) return;
  ktx2 = new KTX2Loader().setTranscoderPath(`${GAME_BASE}basis/`).detectSupport(renderer);
  gltf = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
}

/** A GLB under public/game/ (path relative to it), loaded once. */
export function loadGlb(path: string): Promise<GLTF> {
  if (!gltf) throw new Error('initLoaders first');
  let p = glbs.get(path);
  if (!p) {
    loadStats.pending++;
    const loader = gltf;
    p = fetch(`${GAME_BASE}${path}`).then(async (r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      const buf = await r.arrayBuffer();
      loadStats.files++;
      loadStats.bytes += buf.byteLength;
      return loader.parseAsync(await unzip(buf), `${GAME_BASE}${path.slice(0, path.lastIndexOf('/') + 1)}`);
    }).finally(() => {
      loadStats.pending--;
    });
    glbs.set(path, p);
  }
  return p;
}

const textures = new Map<string, Promise<Texture>>();

/** A KTX2 texture under public/game/, loaded once. */
export function loadKtx2(path: string): Promise<Texture> {
  if (!ktx2) throw new Error('initLoaders first');
  let p = textures.get(path);
  if (!p) {
    const loader = ktx2;
    loadStats.pending++;
    p = fetch(`${GAME_BASE}${path}`).then(async (r) => {
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      const buf = await r.arrayBuffer();
      loadStats.files++;
      loadStats.bytes += buf.byteLength;
      return new Promise<Texture>((resolve, reject) => loader.parse(buf, (t) => resolve(t), reject));
    }).finally(() => {
      loadStats.pending--;
    });
    textures.set(path, p);
  }
  return p;
}

/** Fetches a file into the HTTP cache without parsing it (preloading the next scene). */
export function prefetch(path: string): void {
  void fetch(`${GAME_BASE}${path}`).catch(() => undefined);
}

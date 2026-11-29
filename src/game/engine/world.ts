// The lean runtime's world (docs/EFFICIENCY_PLAN.md §4): the renderer, one scene (the house, the cast, the clouds),
// the frame loop (the tier's frame cap; frame hooks for free roam, cut scenes and sessions), the people's light from the
// probe of the room in focus, and the loading flow: the title shows first, the house, Sophie, the roam clips and the
// core sounds load behind it, then every program compiles (compileAsync) behind the loading screen. No React.
import { Color, type PerspectiveCamera, Scene, Vector3 } from 'three';
import { initLoaders, loadPack, loadStats } from './assets.ts';
import { audioContext, preloadSounds } from './audio.ts';
import { LeanCharacter } from './character.ts';
import { type ClipSet, clipSet } from './clips.ts';
import { Clouds } from './clouds.ts';
import { LeanHouse } from './house.ts';
import { LIGHT } from './materials.ts';
import { gpuTest, saveTier, savedTier } from './quality.ts';
import { Renderer } from './renderer.ts';
import { sophieParts } from './cast.ts';

export type FrameHook = (dt: number) => void;

/** The people's light over the probe: the ambient share and the key's strength (x the room's baked mean light). */
const AMBIENT = 1.6;
const KEY = 2.2;
const HEAD_A = new Vector3();
const HEAD_B = new Vector3();

/** A neutral studio light for the creator (no room): soft from above, a little from the front. */
const STUDIO_SH: number[] = [2.4, 2.35, 2.3, 0.9, 0.88, 0.86, 0.35, 0.34, 0.33, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -0.1, -0.1, -0.1];

export class LeanWorld {
  readonly renderer: Renderer;
  readonly scene = new Scene();
  readonly clouds = new Clouds();
  house: LeanHouse | null = null;
  him: LeanCharacter | null = null;
  sophie: LeanCharacter | null = null;
  sophieSet: ClipSet | null = null;
  readonly hooks = new Set<FrameHook>();
  /** Where the light comes from (the probe of the room this point is in). */
  readonly focus = new Vector3(-3.3, 1, 1.7);
  private last = 0;
  private running = false;
  private houseLoad: Promise<void> | null = null;
  ready = false;
  /** The creator's stage (no house): him alone on a plain background. */
  creator = false;
  /** The last 600 frames' work in ms (logic + draw + GPU finish with ?benchSync). */
  readonly work = new Float32Array(600);
  private workAt = 0;
  /** Called right after each drawn frame (the dev hooks' capture reads the canvas then). */
  onFrame: ((canvas: HTMLCanvasElement) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.renderer = new Renderer(parent);
    initLoaders(this.renderer.gl);
    this.scene.background = new Color(0x15171c);
    this.scene.add(this.clouds.mesh);
    const tier = savedTier() ?? gpuTest(this.renderer.gl);
    if (!savedTier()) saveTier(tier);
    this.renderer.setTier(tier);
  }

  get camera(): PerspectiveCamera {
    return this.renderer.camera;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = (now: number): void => {
      requestAnimationFrame(loop);
      if (!this.renderer.due(now)) return;
      const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
      this.last = now;
      const t0 = performance.now();
      for (const h of this.hooks) h(dt);
      this.clouds.setHeads(this.him?.eyePosition(HEAD_A) ?? null, this.sophie?.eyePosition(HEAD_B) ?? null);
      this.clouds.update(dt);
      this.updateLight();
      this.renderer.render(this.scene, now);
      // The frame's work: the world's logic, the draw and (with ?benchSync) the GPU's finish (the perf gate's frame time).
      this.work[this.workAt++ % this.work.length] = performance.now() - t0;
      this.onFrame?.(this.renderer.canvas);
    };
    requestAnimationFrame(loop);
  }

  /** The house, Sophie, her clips and the core sounds (started behind the title; awaited by New game / Continue). */
  loadHouse(): Promise<void> {
    this.houseLoad ??= (async () => {
      const pack = await loadPack();
      const [house, sophie, set] = await Promise.all([LeanHouse.load('day'), LeanCharacter.load('sophie', sophieParts(pack, 'dressed')), clipSet('roam-sophie')]);
      this.house = house;
      this.sophie = sophie;
      this.sophieSet = set;
      this.scene.add(house.group);
      this.scene.add(sophie.group, sophie.shadow);
      void preloadSounds(['fart.short', 'fart.long', 'lib.sniff']).catch(() => undefined);
    })();
    return this.houseLoad;
  }

  /** Every program the game draws compiles now, behind the loading screen (none is created during play). */
  async warm(): Promise<void> {
    this.clouds.warm();
    this.updateLight();
    await this.renderer.warm(this.scene);
    this.ready = true;
  }

  /** The people's light: the probe of the room the focus is in (the creator: a studio light). */
  updateLight(): void {
    const room = this.creator ? null : this.house?.roomAt(this.focus.x, this.focus.z) ?? null;
    const sh = room?.sh;
    for (let k = 0; k < 9; k++) {
      const v = LIGHT.sh.value[k]!;
      if (sh) v.copy(sh[k]!).multiplyScalar(AMBIENT);
      else v.set(STUDIO_SH[k * 3]!, STUDIO_SH[k * 3 + 1]!, STUDIO_SH[k * 3 + 2]!);
    }
    // The key: from the probe's strongest direction (its L1 band) lifted toward the windows' height, as strong as the
    // light on the room's surfaces (its baked mean): a single probe in the middle of a room sees mostly the dim floor and
    // ceiling, so without it faces read several times darker than the walls beside them (and light skin read dark).
    const lum = (i: number): number => LIGHT.sh.value[i]!.x * 0.3 + LIGHT.sh.value[i]!.y * 0.59 + LIGHT.sh.value[i]!.z * 0.11;
    const dir = new Vector3(lum(3), lum(1), lum(2));
    if (dir.length() > 1e-4) {
      dir.normalize();
      dir.y = Math.max(dir.y, 0.35);
      LIGHT.keyDir.value.copy(dir.normalize());
    }
    const k = room ? room.lightMean * Math.PI * KEY : 0.9;
    LIGHT.keyColor.value.setRGB(k, k * 0.96, k * 0.9);
  }

  /** The frame work of the last `n` frames (ms), oldest first. */
  recentWork(n: number): number[] {
    const count = Math.min(n, this.workAt, this.work.length);
    const out: number[] = [];
    for (let i = this.workAt - count; i < this.workAt; i++) out.push(this.work[i % this.work.length]!);
    return out;
  }

  /** Download and memory numbers for the perf gate. */
  stats(): { calls: number; triangles: number; programs: number; textureBytes: number; geometryBytes: number; files: number; bytes: number } {
    const m = this.renderer.memory(this.scene);
    const s = this.renderer.stats;
    return { calls: s.calls, triangles: s.triangles, programs: s.programs, ...m, files: loadStats.files, bytes: loadStats.bytes };
  }

  resumeAudio(): void {
    audioContext();
  }
}

let world: LeanWorld | null = null;

export function leanWorld(): LeanWorld | null {
  return world;
}

export function createWorld(parent: HTMLElement): LeanWorld {
  world ??= new LeanWorld(parent);
  return world;
}

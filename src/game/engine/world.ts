// The lean runtime's world (docs/EFFICIENCY_PLAN.md §4): the renderer, one scene (the house, the cast, the clouds),
// the frame loop (the tier's frame cap; frame hooks for free roam, cut scenes and sessions), the people's light from the
// probe of the room in focus, and the loading flow: the title shows first, the house, Sophie, the roam clips and the
// core sounds load behind it, then every program compiles (compileAsync) behind the loading screen. No React.
import { Color, type PerspectiveCamera, Scene, Vector3 } from 'three';
import { initLoaders, loadPack, loadStats } from './assets.ts';
import { audioContext, preloadSounds } from './audio.ts';
import { CHARACTERS, LeanCharacter } from './character.ts';
import { type ClipSet, clipSet } from './clips.ts';
import { Clouds } from './clouds.ts';
import { type HousePeriod, lightAt } from '../core/daylight.ts';
import { LeanHouse, levelAtY } from './house.ts';
import { LIGHT } from './materials.ts';
import { UPPER_Y } from '../data/upstairs.ts';
import { catchStill } from './limbNet.ts';
import { dentFurniture, pressBodies } from './press.ts';
import { gpuTest, saveTier, savedTier } from './quality.ts';
import { Renderer } from './renderer.ts';
import { sophieParts } from './cast.ts';
import { playSettings } from '../world/playSettings.ts';
import { game } from '../world/store.ts';
import { loadSlot } from '../world/saveSlot.ts';
import { START_TIME } from '../core/save.ts';

export type FrameHook = (dt: number) => void;

/** The people's light: its target irradiance (x pi x the room's baked mean light), the probe's and the key's shares. */
const TARGET = 1.6;
const AMBIENT = 0.55;
const KEY = 0.75;
/**
 * The exposure at night (the house and the people): the night bake's lamps left the night frame about 1.5 times brighter
 * than the day's (walls 169 against 114 in sRGB), so her skin went up into the tone curve's white shoulder (the user,
 * 2026-11-29: "sophie has almost the same color of the wall"). Night now reads a little dimmer than day.
 */
const NIGHT_EXPOSURE = 0.42;
/** Each period's exposure. */
const EXPOSURE: Readonly<Record<HousePeriod, number>> = { night: NIGHT_EXPOSURE, evening: 0.72, day: 2 };

/** The hour the house is lit for behind the title: the saved game's (Continue), else a new game's morning. */
async function startTime(): Promise<number> {
  return (await loadSlot())?.time ?? START_TIME;
}

/** A neutral studio light for the creator (no room): soft from above, a little from the front. */
const STUDIO_SH: number[] = [2.4, 2.35, 2.3, 0.9, 0.88, 0.86, 0.35, 0.34, 0.33, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -0.1, -0.1, -0.1];

export class LeanWorld {
  readonly renderer: Renderer;
  readonly scene = new Scene();
  /** The clouds' own scene, drawn over the other (renderer.ts). */
  readonly smoke = new Scene();
  readonly clouds = new Clouds();
  house: LeanHouse | null = null;
  him: LeanCharacter | null = null;
  sophie: LeanCharacter | null = null;
  sophieSet: ClipSet | null = null;
  readonly hooks = new Set<FrameHook>();
  /** Where the light comes from (the probe of the room this point is in; its height picks the storey). */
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
    this.smoke.add(this.clouds.mesh);
    const tier = savedTier() ?? gpuTest(this.renderer.gl);
    if (!savedTier()) saveTier(tier);
    this.renderer.setTier(tier);
  }

  /** The girl of the scene on air (the clouds are thinner over her face and his); none: Sophie. */
  rider: LeanCharacter | null = null;
  /** The others on him or beside him in it. */
  others: LeanCharacter[] = [];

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
      this.contacts();
      this.clouds.setBodies(this.camera, this.heads());
      this.clouds.update(dt);
      this.followClock();
      this.updateLight();
      this.renderer.render(this.scene, now, this.smoke);
      this.house?.soft.drawn();
      // The frame's work: the world's logic, the draw and (with ?benchSync) the GPU's finish (the perf gate's frame time).
      this.work[this.workAt++ % this.work.length] = performance.now() - t0;
      this.onFrame?.(this.renderer.canvas);
    };
    requestAnimationFrame(loop);
  }

  /** A girl who is not walking in free roam: her feet and arms out of the floor and the furniture (engine/limbNet.ts). */
  private still(c: LeanCharacter, him: boolean): void {
    const moved = c.group.position.distanceToSquared(c.stood) > 1e-7;
    c.stood.copy(c.group.position);
    if (him || moved) return;
    const floor = c.group.position.y > UPPER_Y / 2 ? UPPER_Y : 0;
    if (Math.abs(c.group.position.y - floor) < 0.03) catchStill(c, floor);
  }

  /** Soft contact for this frame's poses (engine/press.ts): flesh in scenes and sessions, the soft furniture always. */
  contacts(): void {
    const here = [...CHARACTERS].filter((c) => c.group.parent && c.group.visible);
    for (const c of here) c.group.updateMatrixWorld();
    const phase = game.get().phase;
    const him = this.him?.group.parent ? this.him : null;
    if (phase === 'roam') for (const c of here) this.still(c, c === him);
    if (him && !him.group.visible) him.group.updateMatrixWorld();
    pressBodies(him, here.filter((c) => c !== him), phase === 'session' || phase === 'cutscene' || phase === 'result');
    this.house?.soft.draw(dentFurniture(him && !him.group.visible && phase !== 'roam' ? [him, ...here] : here));
  }

  /** The house, Sophie, her clips and the core sounds (started behind the title; awaited by New game / Continue). */
  loadHouse(): Promise<void> {
    this.houseLoad ??= (async () => {
      const pack = await loadPack();
      const [house, sophie, set] = await Promise.all([LeanHouse.load(lightAt(await startTime(), playSettings().lighting)), LeanCharacter.load('sophie', sophieParts(pack, 'dressed')), clipSet('roam-sophie')]);
      this.house = house;
      this.sophie = sophie;
      this.sophieSet = set;
      this.scene.add(house.group);
      this.scene.add(sophie.group, sophie.shadow);
      void preloadSounds(['fart.short', 'fart.long', 'lib.sniff']).catch(() => undefined);
    })();
    return this.houseLoad;
  }

  /** Whose faces the clouds stay thinner over. */
  heads(): Array<LeanCharacter | null> {
    return [this.him, this.rider ?? this.sophie, ...this.others];
  }

  /** The house's light by the game's clock (core/daylight.ts), or the look held in the settings. */
  private followClock(): void {
    const time = game.get().save?.time;
    if (time === undefined || !this.house || this.creator) return;
    void this.house.setLight(lightAt(time, playSettings().lighting)).catch(() => undefined);
  }

  /** Every baked light of the house loaded (one after the other, in the background), when the clock drives it. */
  async loadLights(): Promise<void> {
    if (!this.house || playSettings().lighting !== 'cycle') return;
    for (const p of ['day', 'evening', 'night'] as const) await this.house.ensurePeriod(p).catch(() => undefined);
  }

  /** Every program the game draws compiles now, behind the loading screen (none is created during play). */
  async warm(): Promise<void> {
    this.clouds.warm();
    this.updateLight();
    // Both storeys for the warm-up frame, so every room's textures are on the GPU before play (no hitch upstairs).
    this.house?.showAll(true);
    await this.renderer.warm(this.scene, [], this.smoke);
    this.house?.showAll(false);
    this.ready = true;
  }

  /** The people's light: the probe of the room the focus is in (the creator: a studio light). */
  updateLight(): void {
    const l = this.house?.light;
    LIGHT.exposure.value = (this.creator || !l ? 1 : EXPOSURE[l.from] + (EXPOSURE[l.to] - EXPOSURE[l.from]) * (l.from === l.to ? 0 : l.mix)) * LIGHT.dim.value;
    const room = this.creator ? null : this.house?.roomAt(this.focus.x, this.focus.z, levelAtY(this.focus.y)) ?? null;
    const sh = room?.sh;
    // A single probe in the middle of a room sees mostly the dim floor and ceiling, so its light alone left faces
    // several times darker than the walls beside them (light skin read dark), and fixed factors over it overshot in the
    // brighter living room. So the people's light is set from the room's own baked brightness (its lightmaps' mean):
    // the probe gives the colour and the shape, scaled so its average irradiance is AMBIENT of the target; the key, from
    // the probe's strongest direction lifted toward the windows' height, KEY of it; the camera-side fill a share of the key.
    const target = room ? room.lightMean * Math.PI * TARGET : 0;
    const scale = sh ? (AMBIENT * target) / Math.max(1e-3, 0.886 * (sh[0]!.x * 0.3 + sh[0]!.y * 0.59 + sh[0]!.z * 0.11)) : 1;
    for (let k = 0; k < 9; k++) {
      const v = LIGHT.sh.value[k]!;
      if (sh) v.copy(sh[k]!).multiplyScalar(scale);
      else v.set(STUDIO_SH[k * 3]!, STUDIO_SH[k * 3 + 1]!, STUDIO_SH[k * 3 + 2]!);
    }
    // The key's direction from the probe's L1 band before it is tamed; then the bands' strength is held to a share of
    // the average (a sunlit patch near the probe gave one side of a face nearly all the light: washed out at close range).
    const lum = (i: number): number => LIGHT.sh.value[i]!.x * 0.3 + LIGHT.sh.value[i]!.y * 0.59 + LIGHT.sh.value[i]!.z * 0.11;
    const dir = new Vector3(lum(3), lum(1), lum(2));
    if (sh) {
      const l0 = LIGHT.sh.value[0]!.length();
      for (let k = 1; k < 9; k++) {
        const v = LIGHT.sh.value[k]!;
        const cap = (k < 4 ? 0.45 : 0.25) * l0;
        if (v.length() > cap) v.setLength(cap);
      }
    }
    if (dir.length() > 1e-4) {
      dir.normalize();
      dir.y = Math.max(dir.y, 0.35);
      LIGHT.keyDir.value.copy(dir.normalize());
    }
    const k = room ? target * KEY : 0.9;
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

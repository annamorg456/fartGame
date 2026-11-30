// The house on the lean runtime (docs/EFFICIENCY_PLAN.md §4.1, §4.2): each room one baked GLB (its surfaces with the
// room material: albedo x the baked light, one program for all), the window views (unlit), the pieces the game moves
// (the coffee table and its books: lit like the rest of the room, by a flat light at the room's mean), the walking grid
// (core/nav.ts from the baked inputs), BVH raycasts for the roam camera, and each room's light probe for the people.
// W1 (the upstairs): two storeys. Each room and window view belongs to one; one storey is shown at a time (plus what is
// seen of the other through the stairwell), each has its own walking grid, and the camera's raycasts only meet the
// storey shown. In free roam, cut scenes and sessions only the rooms the lens can see through the openings are drawn
// (engine/portals.ts): a view across the house drew every room. The ground floor loads first; the upper floor loads
// when asked (ensureLevel: in the background once play has started; the stairs' fade waits for it).
import {
  type BufferGeometry, Color, Group, Matrix4, Mesh, MeshBasicMaterial, type MeshStandardMaterial, type Object3D, type PerspectiveCamera, Raycaster, Sphere,
  type Texture, Vector3,
} from 'three';
import { acceleratedRaycast, computeBoundsTree, type MeshBVH } from 'three-mesh-bvh';
import { NavGrid } from '../core/nav.ts';
import type { RoomId } from '../core/contracts.ts';
import { type HouseLight, type HousePeriod, held, mainPeriod, periodsOf } from '../core/daylight.ts';
import { CEILING, type Level, LEVEL_Y, SEEN_THROUGH, STAIRWELL, THROUGH_STAIRWELL, UPPER_Y } from '../data/upstairs.ts';
import { type HousePack, type LevelPack, loadGlb, loadKtx2, loadPack } from './assets.ts';
import { type BackdropSide, closeBackdropRing, mirrorWrap } from './backdropRing.ts';
import { LIGHT, roomMaterial, type RoomUniforms, WHITE } from './materials.ts';
import { refine } from './refine.ts';
import { holePortal, openingPortals, type Portal, visibleRooms } from './portals.ts';

Mesh.prototype.raycast = acceleratedRaycast;

export interface RoomState {
  id: RoomId;
  object: Object3D;
  rect: readonly [number, number, number, number];
  /** The storey (0 ground, 1 upper). */
  level: Level;
  /** L2 SH (9 colours), or null. */
  sh: Vector3[] | null;
  lightScale: number;
  lightMean: number;
  meshes: Mesh[];
}

/** One period's light on a room: its lightmap (once loaded), level, mean and probe. */
interface RoomLight {
  map: Texture;
  scale: number;
  mean: number;
  sh: Vector3[] | null;
}

/** The outside views' colour per period (× their day photo), and the plain sky's. */
const OUTSIDE: Readonly<Record<HousePeriod, { view: number; sky: number }>> = {
  night: { view: 0x161d2e, sky: 0x0b1120 }, evening: { view: 0xffb877, sky: 0xe8a66a }, day: { view: 0xffffff, sky: 0x9cc3e6 },
};
/** A sunrise's warmth over the outside. */
const DAWN = new Color(1, 0.78, 0.58);
/** The baked period (pack.json house.day.periods) of each. */
const BAKED: Readonly<Record<HousePeriod, string | null>> = { night: 'night', evening: 'golden', day: null };

const ray = new Raycaster();
ray.firstHitOnly = true;
const probe = new Sphere();
const local = new Vector3();
const outsideB = new Color();

/** The storey a height is on (a point a little under the upper floor still counts as below it). */
export const levelAtY = (y: number): Level => (y > UPPER_Y - 0.3 ? 1 : 0);

/** The storeys of a pack: its `levels`, or the one-storey fields of an older bake. */
function levelsOf(house: HousePack): LevelPack[] {
  if (house.levels?.length) return house.levels;
  return [{ level: 0, y: 0, nav: house.nav ?? null, backdrops: house.backdrops ?? null, backdropMaps: house.backdropMaps ?? {} }];
}

/** The baked pieces that give way under people (engine/press.ts): by their material, whatever room. */
const RUG = /:rug$/;

/** A piece pressed flat onto what it lies on (its lowest point stays). */
function flatten(g: BufferGeometry, k: number): void {
  g.computeBoundingBox();
  const y = g.boundingBox!.min.y;
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, y + (p.getY(i) - y) * k);
}
const SOFT = /:(fabric|throw_pillows_01|sheet|duvet|pillows|dining_chair_02|upholstery)$/;

export class LeanHouse {
  readonly group = new Group();
  readonly rooms = new Map<string, RoomState>();
  /** Every room surface (the camera raycasts `shownMeshes`). */
  readonly collide: Mesh[] = [];
  readonly movable = new Map<string, { object: Object3D; home: Vector3 }>();
  /** The ground floor's walking grid (Sophie's; his on the ground floor). */
  nav: NavGrid | null = null;
  pack: HousePack | null = null;
  /** The storey shown. */
  level: Level = 0;
  /** The light it is drawn with (core/daylight.ts: two baked periods and how far between them). */
  light: HouseLight = held('day');
  /** Each period's light per room, loaded (a storey's rooms as it loads, another period's when it is asked for). */
  private readonly lights = new Map<HousePeriod, Map<string, RoomLight>>();
  private readonly periodLoads = new Map<string, Promise<void>>();
  /** The light asked for while its bakes load. */
  private wanted: HouseLight | null = null;
  private uploadTexture: ((t: Texture) => void) | undefined;
  private readonly navs = new Map<Level, NavGrid>();
  private readonly backdrops = new Map<Level, Object3D>();
  private shownMeshes: Mesh[] = [];
  private movableShown = true;
  /** The rooms the culling may draw: the storey's and the other's seen through the stairwell (THROUGH_STAIRWELL). */
  private allowed = new Set<string>();
  /** The rooms setLevel shows (the storey, the room seen through the stairwell): drawn when the culling has no start. */
  private base = new Set<string>();
  private portals: Portal[] = [];
  private readonly viewProj = new Matrix4();
  /** Each room mesh's world-to-local matrix (the meshes never move). */
  private readonly toLocal = new Map<Mesh, Matrix4>();
  /** The storeys loaded or loading. */
  private readonly loading = new Map<Level, Promise<void>>();
  /** The rooms whose raycast trees are built (a storey's, the first time it is shown: behind the loading screen or a fade). */
  private readonly trees = new Set<string>();

  /**
   * The house with its ground floor loaded (the walking grids and the openings of every storey: they are in the pack),
   * with `light`: the day bake's rooms, at night and in the evening with that period's lightmaps and probes (the day's
   * light where a room has no bake of it).
   */
  static async load(light: HouseLight = held('day')): Promise<LeanHouse> {
    const h = new LeanHouse();
    h.group.name = 'house';
    const pack = await loadPack();
    const house = pack.house?.day;
    if (!house) throw new Error('The baked house is missing: npm run pipeline -- game-pack house');
    h.pack = house;
    h.light = light;
    const levelOf = (room: { level?: number }): Level => (room.level === 1 ? 1 : 0);
    const portalRooms = Object.entries(house.rooms).map(([id, r]) => ({ id, rect: r.rect, y: LEVEL_Y[levelOf(r)], level: levelOf(r) }));
    for (const lv of levelsOf(house)) {
      const level: Level = lv.level === 1 ? 1 : 0;
      if (!lv.nav) continue;
      h.navs.set(level, new NavGrid(lv.nav));
      h.portals.push(...openingPortals(portalRooms, lv.nav.openings, level));
    }
    // The stairwell, up to the top of the staircase's newel (the stairs are the entrance hall's: seen from the landing).
    if (house.rooms.entrance && house.rooms.landing) h.portals.push(holePortal('entrance', 'landing', STAIRWELL, CEILING, UPPER_Y + 1.1));
    h.nav = h.navs.get(0) ?? null;
    await h.ensureLevel(0);
    if (house.movable?.glb) {
      const gltf = await loadGlb(house.movable.glb);
      const living = h.rooms.get('living');
      for (const child of [...gltf.scene.children]) {
        child.traverse((o) => {
          const mesh = o as Mesh;
          if (!mesh.isMesh) return;
          const src = mesh.material as MeshStandardMaterial;
          // Not in the bake (the game moves them): a flat light at the room's mean.
          mesh.material = roomMaterial(src.map ?? null, src.color ?? new Color(1, 1, 1), WHITE, (living?.lightMean ?? 0.2) * 1.4, src.alphaTest > 0 ? src.alphaTest : 0);
        });
        h.group.add(child);
        h.movable.set(child.name, { object: child, home: child.position.clone() });
      }
    }
    h.setLevel(0);
    h.applyLight();
    return h;
  }

  /** A room's raycast trees (BVH), built once: tens of milliseconds a room, so never while a storey is in view. */
  private buildTrees(r: RoomState): void {
    if (this.trees.has(r.id)) return;
    for (const mesh of r.meshes) {
      (mesh.geometry as unknown as { computeBoundsTree: typeof computeBoundsTree }).computeBoundsTree = computeBoundsTree;
      (mesh.geometry as unknown as { computeBoundsTree: () => void }).computeBoundsTree();
    }
    this.trees.add(r.id);
  }

  /** True once a storey's rooms are loaded. */
  hasLevel(level: Level): boolean {
    return [...this.rooms.values()].some((r) => r.level === level);
  }

  /**
   * Loads a storey's rooms and window views (once; later calls wait for the same load). `upload` puts each new texture
   * on the GPU right away (no hitch the first time the storey is shown).
   */
  ensureLevel(level: Level, upload?: (t: Texture) => void): Promise<void> {
    let p = this.loading.get(level);
    if (!p) {
      p = this.loadLevel(level, upload);
      this.loading.set(level, p);
    }
    return p;
  }

  private async loadLevel(level: Level, upload?: (t: Texture) => void): Promise<void> {
    const house = this.pack!;
    this.uploadTexture = upload ?? this.uploadTexture;
    const own = Object.entries(house.rooms).filter(([, r]) => (r.level === 1 ? 1 : 0) === level);
    const now = periodsOf(this.light);
    await Promise.all(own.map(async ([id, room]) => {
      const [gltf, ...lit] = await Promise.all([loadGlb(room.glb), ...now.map((p) => this.loadRoomLight(p, id))]);
      const object = gltf.scene;
      object.name = `room-${id}`;
      const lightMap = lit[0]?.map ?? WHITE;
      const meshes: Mesh[] = [];
      object.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as MeshStandardMaterial;
        const alpha = src.alphaTest > 0 ? src.alphaTest : src.transparent ? 0.5 : 0;
        // The baked piece it is (the bake merges a room by material: 'living:throw_pillows_01') and its room, for
        // hideBaked and liftBaked (W3).
        mesh.userData.material = src.name;
        mesh.userData.room = id;
        const soft = SOFT.test(src.name);
        // Rugs lie flat: at their modelled 2 cm everybody's toes are in them.
        if (RUG.test(src.name)) flatten(mesh.geometry, 0.3);
        if (soft) {
          mesh.updateWorldMatrix(true, false);
          mesh.geometry = refine(mesh.geometry, mesh.matrixWorld);
        }
        mesh.material = roomMaterial(src.map ?? null, src.color ?? new Color(1, 1, 1), lightMap, lit[0]?.scale ?? 1, alpha, soft);
        if (upload && src.map) upload(src.map);
        mesh.matrixAutoUpdate = false;
        this.collide.push(mesh);
        meshes.push(mesh);
      });
      object.updateMatrixWorld(true);
      // Hidden until its storey is shown (the culling and setLevel decide from then on).
      object.visible = level === this.level;
      this.group.add(object);
      const sh = room.probe ? Array.from({ length: 9 }, () => new Vector3()) : null;
      this.rooms.set(id, { id: id as RoomId, object, rect: room.rect, level, sh, lightScale: lit[0]?.scale ?? 1, lightMean: lit[0]?.mean ?? 0.2, meshes });
    }));
    // The light may have moved on while it loaded.
    for (const p of periodsOf(this.light)) if (!this.hasPeriod(p)) await this.ensurePeriod(p);
    this.applyLight();
    const lv = levelsOf(house).find((l) => l.level === level);
    if (lv?.backdrops) {
      const b = await this.loadBackdrops(lv.backdrops, lv.backdropMaps);
      b.visible = level === this.level;
      this.backdrops.set(level, b);
    }
    // A storey loaded while another is shown: the room seen through the stairwell joins it.
    this.setLevel(this.level);
  }

  /**
   * One storey's window views (a plane per side, unlit, its side's picture), closed into a ring at the corners
   * (engine/backdropRing.ts: a grazing look out of a window near a corner saw the clear colour between two planes).
   */
  private async loadBackdrops(glb: string, maps: Record<string, string>): Promise<Object3D> {
    const gltf = await loadGlb(glb);
    const textures: Record<string, Texture> = {};
    await Promise.all(Object.entries(maps).map(async ([side, path]) => {
      textures[side] = await loadKtx2(path);
      mirrorWrap(textures[side]);
    }));
    const planes: Partial<Record<BackdropSide, Mesh>> = {};
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const side = /backdrop_(north|south|east|west)/.exec(`${mesh.name} ${mesh.parent?.name ?? ''}`)?.[1] as BackdropSide | undefined;
      const map = side ? textures[side] : undefined;
      mesh.material = new MeshBasicMaterial({ map: map ?? null, color: this.outside(map ? 'view' : 'sky', new Color()), fog: false });
      if (side) planes[side] = mesh;
    });
    closeBackdropRing(planes);
    this.group.add(gltf.scene);
    return gltf.scene;
  }

  /** One room's light in a period (its lightmap loaded once, on the GPU when an upload is given). */
  private async loadRoomLight(period: HousePeriod, id: string): Promise<RoomLight | null> {
    const had = this.lights.get(period)?.get(id);
    if (had) return had;
    const house = this.pack!;
    const day = house.rooms[id];
    if (!day) return null;
    const baked = BAKED[period];
    const room = { ...day, ...(baked ? house.periods?.[baked]?.rooms[id] : undefined) };
    const map = room.lightmap ? await loadKtx2(room.lightmap) : WHITE;
    const raced = this.lights.get(period)?.get(id);
    if (raced) return raced;
    if (map !== WHITE) this.uploadTexture?.(map);
    const sh = room.probe ? Array.from({ length: 9 }, (_, k) => new Vector3(room.probe!.sh[k * 3]!, room.probe!.sh[k * 3 + 1]!, room.probe!.sh[k * 3 + 2]!)) : null;
    const light: RoomLight = { map, scale: room.lightScale ?? 1, mean: room.lightMean ?? 0.2, sh };
    let rooms = this.lights.get(period);
    if (!rooms) this.lights.set(period, (rooms = new Map()));
    rooms.set(id, light);
    return light;
  }

  /** A period's lightmaps on every room loaded (once a storey; in the background before the light gets there). */
  ensurePeriod(period: HousePeriod): Promise<void> {
    const ids = [...this.rooms.keys()];
    const key = `${period}:${ids.length}`;
    let p = this.periodLoads.get(key);
    if (!p) {
      // One room after the other: no burst of uploads in a frame of play.
      p = (async () => {
        for (const id of ids) await this.loadRoomLight(period, id);
      })();
      // A failed download is asked for again later.
      p.catch(() => this.periodLoads.delete(key));
      this.periodLoads.set(key, p);
    }
    return p;
  }

  private hasPeriod(period: HousePeriod): boolean {
    const l = this.lights.get(period);
    return !!l && [...this.rooms.keys()].every((id) => l.has(id));
  }

  /**
   * The light of the moment (every frame in free roam: the clock's, core/daylight.ts). A bake it needs that is not
   * loaded yet loads first; the light before it stays until then. Resolves once it shows.
   */
  async setLight(light: HouseLight): Promise<void> {
    const l = this.light;
    if (l.from === light.from && l.to === light.to && Math.abs(l.mix - light.mix) < 1e-3) {
      this.wanted = null;
      return;
    }
    this.wanted = light;
    const missing = periodsOf(light).filter((p) => !this.hasPeriod(p));
    if (missing.length) await Promise.all(missing.map((p) => this.ensurePeriod(p)));
    if (this.wanted !== light) return;
    this.wanted = null;
    this.light = light;
    this.applyLight();
  }

  /** The light it mostly is. */
  get period(): HousePeriod {
    return mainPeriod(this.light);
  }

  /** The light on every room loaded: lightmaps, levels, probes, the pieces the game moves, the outside of the windows. */
  private applyLight(): void {
    const { from, to } = this.light;
    const mix = from === to ? 0 : this.light.mix;
    LIGHT.mix.value = mix;
    const A = this.lights.get(from);
    const B = this.lights.get(to);
    for (const r of this.rooms.values()) {
      const a = A?.get(r.id) ?? B?.get(r.id);
      const b = B?.get(r.id) ?? a;
      if (!a || !b) continue;
      for (const m of r.meshes) {
        const u = (m.material as unknown as { uniforms: RoomUniforms }).uniforms;
        u.lightMap.value = a.map;
        u.lightScale.value = a.scale;
        u.lightMapB.value = b.map;
        u.lightScaleB.value = b.scale;
      }
      r.lightScale = a.scale + (b.scale - a.scale) * mix;
      r.lightMean = a.mean + (b.mean - a.mean) * mix;
      if (r.sh && a.sh && b.sh) for (let k = 0; k < 9; k++) r.sh[k]!.lerpVectors(a.sh[k]!, b.sh[k]!, mix);
    }
    const living = this.rooms.get('living');
    for (const m of this.movable.values()) {
      m.object.traverse((o) => {
        const u = ((o as Mesh).material as unknown as { uniforms?: RoomUniforms } | undefined)?.uniforms;
        if (u?.lightScale) u.lightScale.value = u.lightScaleB.value = (living?.lightMean ?? 0.2) * 1.4;
      });
    }
    for (const b of this.backdrops.values()) {
      b.traverse((o) => {
        const mat = (o as Mesh).material as MeshBasicMaterial | undefined;
        if (mat?.isMeshBasicMaterial) this.outside(mat.map ? 'view' : 'sky', mat.color);
      });
    }
  }

  /**
   * The garden and sky outside the windows were photographed by day: at night they are dimmed to a dark blue, in the
   * evening they take the low sun's colour, at dawn a little of it.
   */
  private outside(what: 'view' | 'sky', out: Color): Color {
    const l = this.light;
    out.set(OUTSIDE[l.from][what]).lerp(outsideB.set(OUTSIDE[l.to][what]), l.from === l.to ? 0 : l.mix);
    return l.dawn > 0 ? out.lerp(outsideB.copy(out).multiply(DAWN), l.dawn) : out;
  }

  /** The walking grid of a storey (the ground floor's when it has none). */
  navOf(level: Level): NavGrid | null {
    return this.navs.get(level) ?? this.nav;
  }

  /** The storeys this house has. */
  get levels(): Level[] {
    return [...new Set([...this.rooms.values()].map((r) => r.level))].sort((a, b) => a - b);
  }

  /**
   * Shows one storey: its rooms, the room seen through the stairwell from it, its window views; the movable pieces
   * stay as the game set them (setMovable) but only on the ground floor. The camera's raycasts follow.
   */
  setLevel(level: Level): void {
    this.level = level;
    const shown = new Set<string>();
    for (const r of this.rooms.values()) {
      if (r.level !== level) continue;
      shown.add(r.id);
      const through = SEEN_THROUGH[r.id];
      if (through) shown.add(through);
    }
    this.shownMeshes = [];
    this.base = shown;
    const through: readonly string[] = THROUGH_STAIRWELL[level];
    this.allowed = new Set([...this.rooms.values()].filter((r) => r.level === level || through.includes(r.id)).map((r) => r.id));
    for (const r of this.rooms.values()) {
      r.object.visible = shown.has(r.id);
      // The camera's raycasts meet this storey only (the lens never leaves it: the ceiling clamp, the room guard).
      if (r.level !== level) continue;
      this.buildTrees(r);
      this.shownMeshes.push(...r.meshes);
    }
    for (const [l, b] of this.backdrops) b.visible = l === level;
    for (const m of this.movable.values()) m.object.visible = this.movableShown && level === 0;
  }

  /**
   * Free roam: of the rooms shown, only those the camera sees through the openings from the room it is in (`fallback`:
   * his spot, when the lens is in no room) are drawn; the movable pieces go with the living room.
   */
  cull(camera: PerspectiveCamera, fallback: { x: number; z: number }): void {
    const at = camera.position;
    this.cullFrom(camera, [this.roomAt(at.x, at.z, levelAtY(at.y)) ?? this.roomAt(fallback.x, fallback.z)]);
  }

  /**
   * Cut scenes and sessions: the same culling, from the room the film camera is in and from the stage's room (her
   * hips), so a camera standing in a wall's thickness never hides the stage. A camera looking across the house from the
   * living room drew every room behind its walls (145 draw calls, the budget is 150).
   */
  cullScene(camera: PerspectiveCamera, stage: Vector3): void {
    const at = camera.position;
    this.cullFrom(camera, [this.roomAt(at.x, at.z, levelAtY(at.y)), this.roomAt(stage.x, stage.z, levelAtY(stage.y))]);
  }

  /**
   * Draws the rooms seen through the openings from any of `starts` (up the stairwell too: the upstairs hall through the
   * landing's archway), each storey's window views while one of its rooms is drawn; no start: what setLevel shows.
   */
  private cullFrom(camera: PerspectiveCamera, starts: ReadonlyArray<RoomState | null>): void {
    const ids = new Set(starts.filter((r): r is RoomState => !!r && this.allowed.has(r.id)).map((r) => r.id));
    let seen: ReadonlySet<string> = this.base;
    if (ids.size) {
      this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const all = new Set<string>();
      for (const id of ids) for (const room of visibleRooms(id, this.portals, this.viewProj, this.allowed)) all.add(room);
      seen = all;
    }
    const drawn = new Set<Level>();
    for (const r of this.rooms.values()) {
      r.object.visible = seen.has(r.id);
      if (r.object.visible) drawn.add(r.level);
    }
    for (const [l, b] of this.backdrops) b.visible = drawn.has(l);
    const living = this.rooms.get('living')?.object.visible ?? true;
    for (const m of this.movable.values()) m.object.visible = this.movableShown && this.level === 0 && living;
  }

  /** The openings between rooms the culling looks through (tests, debugging). */
  get portalCount(): number {
    return this.portals.length;
  }

  /** Every room and window view shown at once (the loading screen's warm-up uploads them all). */
  showAll(on: boolean): void {
    if (!on) {
      this.setLevel(this.level);
      return;
    }
    for (const r of this.rooms.values()) r.object.visible = true;
    for (const b of this.backdrops.values()) b.visible = true;
  }

  /** The room a floor point is in on a storey (default: the one shown; the nearest within 0.3 m of a wall), or null. */
  roomAt(x: number, z: number, level: Level = this.level): RoomState | null {
    let best: RoomState | null = null;
    let dist = 0.3;
    for (const r of this.rooms.values()) {
      if (r.level !== level) continue;
      const [x0, z0, x1, z1] = r.rect;
      const d = Math.max(x0 - x, 0, x - x1) + Math.max(z0 - z, 0, z - z1);
      if (d === 0) return r;
      if (d < dist) {
        dist = d;
        best = r;
      }
    }
    return best;
  }

  /** The room floors ([x0, z0, x1, z1]) of the storey shown, for the roam camera's room guard. */
  get rects(): Array<readonly number[]> {
    return [...this.rooms.values()].filter((r) => r.level === this.level).map((r) => r.rect);
  }

  /** The floor height of the storey shown. */
  get floorY(): number {
    return LEVEL_Y[this.level];
  }

  /** True when no surface of what is shown comes within `r` of `p` (the roam camera's lens needs a little room). */
  roomAround(p: Vector3, r: number): boolean {
    for (const m of this.shownMeshes) {
      const tree = (m.geometry as unknown as { boundsTree?: MeshBVH }).boundsTree;
      if (!tree) continue;
      let inv = this.toLocal.get(m);
      if (!inv) {
        inv = m.matrixWorld.clone().invert();
        this.toLocal.set(m, inv);
      }
      local.copy(p).applyMatrix4(inv);
      const bs = m.geometry.boundingSphere ?? (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere);
      if (bs && local.distanceTo(bs.center) > bs.radius + r) continue;
      probe.set(local, r);
      if (tree.intersectsSphere(probe)) return false;
    }
    return true;
  }

  /** Clear distance from `from` toward `to` (walls and furniture of what is shown), as the studio's collide.ts. */
  clearDistance(from: Vector3, to: Vector3): number {
    const dir = new Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 1e-6) return 0;
    ray.set(from, dir.divideScalar(len));
    ray.far = len;
    const hit = ray.intersectObjects(this.shownMeshes, false)[0];
    return hit ? hit.distance : len;
  }

  /** Free roam keeps the coffee table (and its books) where they stand; the floor session takes them away. */
  setMovable(visible: boolean): void {
    this.movableShown = visible;
    for (const m of this.movable.values()) m.object.visible = visible && this.level === 0;
  }

  /**
   * Hides (or shows again) a piece baked into a room, by its material (W3: the couch session hides the throw pillows
   * under him, as the old stage and the films took them away). Its light stays in the bake around it.
   */
  hideBaked(material: string, hidden: boolean): void {
    this.group.traverse((o) => {
      if ((o as Mesh).isMesh && o.userData.material === material) o.visible = !hidden;
    });
  }

  /**
   * Lifts (or lets go) the baked light of a piece to its room's mean at least (W3: the couch's fabric while the throw
   * pillows are hidden: their baked shadow on its backrest read as a black stain). The rest of its shading stays.
   */
  liftBaked(material: string, on: boolean): void {
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || o.userData.material !== material) return;
      const floor = (mesh.material as { uniforms?: { lightFloor?: { value: number } } }).uniforms?.lightFloor;
      if (floor) floor.value = on ? this.rooms.get(String(o.userData.room))?.lightMean ?? 0.2 : 0;
    });
  }
}

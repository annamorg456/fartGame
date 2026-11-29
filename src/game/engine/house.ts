// The house on the lean runtime (docs/EFFICIENCY_PLAN.md §4.1, §4.2): each room one baked GLB (its surfaces with the
// room material: albedo x the baked light, one program for all), the window views (unlit), the pieces the game moves
// (the coffee table and its books: lit like the rest of the room, by a flat light at the room's mean), the walking grid
// (core/nav.ts from the baked inputs), BVH raycasts for the roam camera, and each room's light probe for the people.
import {
  Color, Group, Mesh, MeshBasicMaterial, type MeshStandardMaterial, type Object3D, Raycaster, type Texture, Vector3,
} from 'three';
import { acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh';
import { NavGrid, type NavInput } from '../core/nav.ts';
import type { RoomId } from '../core/contracts.ts';
import { type HousePack, loadGlb, loadKtx2, loadPack } from './assets.ts';
import { roomMaterial, WHITE } from './materials.ts';

Mesh.prototype.raycast = acceleratedRaycast;

export interface RoomState {
  id: RoomId;
  object: Object3D;
  rect: readonly [number, number, number, number];
  /** L2 SH (9 colours), or null. */
  sh: Vector3[] | null;
  lightScale: number;
  lightMean: number;
}

/** The outside views' colour at night (× their day photo), and the plain sky's. */
const NIGHT_OUTSIDE = 0x161d2e;
const NIGHT_SKY = 0x0b1120;

const ray = new Raycaster();
ray.firstHitOnly = true;

export class LeanHouse {
  readonly group = new Group();
  readonly rooms = new Map<string, RoomState>();
  readonly collide: Mesh[] = [];
  readonly movable = new Map<string, { object: Object3D; home: Vector3 }>();
  nav: NavGrid | null = null;
  pack: HousePack | null = null;
  /** Lit with the night's bake. */
  night = false;

  /** The house with the light of `period`: the day bake's rooms, at night with the night's lightmaps and probes (the
   *  default look, settings `lighting`; the day's light where a room has no night bake). */
  static async load(period: 'day' | 'night' = 'day'): Promise<LeanHouse> {
    const h = new LeanHouse();
    h.group.name = 'house';
    const pack = await loadPack();
    const house = pack.house?.day;
    if (!house) throw new Error('The baked house is missing: npm run pipeline -- game-pack house');
    h.pack = house;
    const lit = period === 'day' ? null : house.periods?.[period]?.rooms ?? null;
    h.night = !!lit;
    await Promise.all(Object.entries(house.rooms).map(async ([id, dayRoom]) => {
      const room = { ...dayRoom, ...lit?.[id] };
      const [gltf, lm] = await Promise.all([loadGlb(room.glb), room.lightmap ? loadKtx2(room.lightmap) : Promise.resolve(null)]);
      const object = gltf.scene;
      object.name = `room-${id}`;
      const lightMap = lm ?? WHITE;
      object.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as MeshStandardMaterial;
        const alpha = src.alphaTest > 0 ? src.alphaTest : src.transparent ? 0.5 : 0;
        // The baked piece it is (the bake merges a room by material: 'living:throw_pillows_01') and its room, for
        // hideBaked and liftBaked.
        mesh.userData.material = src.name;
        mesh.userData.room = id;
        mesh.material = roomMaterial(src.map ?? null, src.color ?? new Color(1, 1, 1), lightMap, room.lightScale ?? 1, alpha);
        (mesh.geometry as unknown as { computeBoundsTree: typeof computeBoundsTree }).computeBoundsTree = computeBoundsTree;
        (mesh.geometry as unknown as { computeBoundsTree: () => void }).computeBoundsTree();
        mesh.matrixAutoUpdate = false;
        h.collide.push(mesh);
      });
      object.updateMatrixWorld(true);
      h.group.add(object);
      const sh = room.probe ? Array.from({ length: 9 }, (_, k) => new Vector3(room.probe!.sh[k * 3]!, room.probe!.sh[k * 3 + 1]!, room.probe!.sh[k * 3 + 2]!)) : null;
      h.rooms.set(id, { id: id as RoomId, object, rect: room.rect, sh, lightScale: room.lightScale ?? 1, lightMean: room.lightMean ?? 0.2 });
    }));
    if (house.backdrops) {
      const gltf = await loadGlb(house.backdrops);
      const maps = (house as HousePack & { backdropMaps?: Record<string, string> }).backdropMaps ?? {};
      const textures: Record<string, Texture> = {};
      await Promise.all(Object.entries(maps).map(async ([side, path]) => {
        textures[side] = await loadKtx2(path);
      }));
      gltf.scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const side = /backdrop_(north|south|east|west)/.exec(`${mesh.name} ${mesh.parent?.name ?? ''}`)?.[1] ?? '';
        // The garden and sky outside the windows were photographed by day: at night they are dimmed to a dark blue.
        const tint = h.night ? (textures[side] ? NIGHT_OUTSIDE : NIGHT_SKY) : textures[side] ? 0xffffff : 0x9cc3e6;
        mesh.material = new MeshBasicMaterial({ map: textures[side] ?? null, color: tint, fog: false });
      });
      h.group.add(gltf.scene);
    }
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
    const nav = (house as HousePack & { nav?: NavInput | null }).nav;
    if (nav) h.nav = new NavGrid(nav);
    return h;
  }

  /** The room a floor point is in (the nearest within 0.3 m of a wall), or null. */
  roomAt(x: number, z: number): RoomState | null {
    let best: RoomState | null = null;
    let dist = 0.3;
    for (const r of this.rooms.values()) {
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

  /** The room floors ([x0, z0, x1, z1]) for the roam camera's room guard. */
  get rects(): Array<readonly number[]> {
    return [...this.rooms.values()].map((r) => r.rect);
  }

  /** Clear distance from `from` toward `to` (walls and furniture), as the studio's collide.ts. */
  clearDistance(from: Vector3, to: Vector3): number {
    const dir = new Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 1e-6) return 0;
    ray.set(from, dir.divideScalar(len));
    ray.far = len;
    const hit = ray.intersectObjects(this.collide, false)[0];
    return hit ? hit.distance : len;
  }

  /** Free roam keeps the coffee table (and its books) where they stand; the floor session takes them away. */
  setMovable(visible: boolean): void {
    for (const m of this.movable.values()) m.object.visible = visible;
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

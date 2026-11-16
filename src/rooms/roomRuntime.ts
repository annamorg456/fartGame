// Room shell runtime (no React): finds the walls, ceiling, floor, glass and backdrop in a loaded shell, applies the
// document's surfaces and hides walls dollhouse-style (SPEC §9.2). Hidden walls move to HIDDEN_LAYER: the camera
// and raycasts ignore that layer, shadow cameras keep it, so a hidden window wall still casts its shadow.
// HOUSE1 (SPEC §47): a house shell has a floor, ceiling and four walls per room (cell); materials are per room
// (walls per room and side, keyed '<cell>:<side>'), backdrops per window side, and the house hiding rule applies.
import {
  Color, EqualStencilFunc, type Material, type Mesh, MeshBasicMaterial, MeshStandardMaterial, type Object3D,
  ReplaceStencilOp, AlwaysStencilFunc, type Texture,
} from 'three';
import type { Vec3 } from '../document/types.ts';
import type { SurfaceTextures } from '../assets/textureCache.ts';
import type { CellInfo } from './cells.ts';
import { clampWallAlbedo } from './surfaces.ts';
import {
  isCameraInHouse, isCeilingHidden, isHouseCeilingHidden, isWallHidden, type WallPlane,
} from './wallVisibility.ts';

export const HIDDEN_LAYER = 1;

/** Moves an object (and its children) to a render layer: HIDDEN_LAYER hides it from the camera and raycasts. */
export function setObjectLayer(object: Object3D, layer: number): void {
  object.traverse((child) => child.layers.set(layer));
}
/** Stencil value of the window glass: the backdrop draws only where the stencil equals it (every bit compared). */
export const STENCIL_WINDOW = 1;
/**
 * ANIME5 (SPEC §46.5): the stencil bit the room shell and room-owned props write in the anime frame (their style
 * variants; every other styled mesh clears it), so the anime edge pass can keep its lines to the room. Clear of
 * STENCIL_WINDOW; the glass writes its value with every bit, so a window pixel is never room.
 */
export const STENCIL_ROOM = 2;

interface WallNode {
  plane: WallPlane;
  object: Object3D;
  hidden: boolean;
  /** HOUSE1: the room the wall belongs to ('' in a single room) and whether it is an outer wall of the house. */
  cell: string;
  outer: boolean;
}

interface CeilingNode {
  object: Object3D;
  height: number;
  hidden: boolean;
}

/** `ssWall` extras: HOUSE1 adds the room (`cell`) and `outer`. */
interface WallMeta {
  side: string;
  normal: Vec3;
  point: Vec3;
  cell?: string;
  outer?: boolean;
}

export interface SurfaceLook {
  textures: SurfaceTextures | null;
  /** Tint (tintable textures) or plain color (paint). */
  color: string;
  roughness: number;
}

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

const setLayer = setObjectLayer;

export class RoomRuntime {
  readonly walls: WallNode[] = [];
  private readonly ceilings: CeilingNode[] = [];
  /** One floor material per room of a house ('' = a single room's floor). */
  private readonly floorMaterials = new Map<string, MeshStandardMaterial>();
  /**
   * SCN1: one material per wall side ('' = a wall mesh without side metadata), so one wall can differ (accent wall).
   * HOUSE1: keyed '<cell>:<side>' in a house.
   */
  private readonly wallMaterials = new Map<string, MeshStandardMaterial>();
  /** Window views per wall side ('' in a single room). */
  private readonly backdropMaterials = new Map<string, MeshBasicMaterial>();
  private forceCeilingHidden = false;
  private backdropTint = '#ffffff';
  private backdropBrightness = 1;
  private lastInside: boolean | null = null;

  /** `cells`: the rooms of a house (HOUSE1); null for a single room. */
  constructor(readonly root: Object3D, entityTag: string, readonly cells: readonly CellInfo[] | null = null) {
    root.traverse((object) => {
      object.userData.roomPart = entityTag;
      const wall = object.userData.ssWall as WallMeta | undefined;
      if (wall) {
        const cell = wall.cell ?? '';
        const side = cell ? `${cell}:${wall.side}` : wall.side;
        this.walls.push({ plane: { side, normal: wall.normal, point: wall.point }, object, hidden: false, cell, outer: wall.outer ?? true });
      }
      const ceiling = object.userData.ssCeiling as { height: number } | undefined;
      if (ceiling) this.ceilings.push({ object, height: ceiling.height, hidden: false });
      if (!isMesh(object)) return;
      // ANIME2 (SPEC §46.2): the shell's style role (viewport/style/roles.ts reads `ssStyleRole`).
      object.userData.ssStyleRole ??= 'room';
      object.castShadow = true;
      object.receiveShadow = true;
      const replaced = materialsOf(object).map((material) => this.replaceMaterial(object, material));
      object.material = Array.isArray(object.material) ? replaced : (replaced[0] ?? object.material);
    });
  }

  private replaceMaterial(mesh: Mesh, material: Material): Material {
    switch (material.name) {
      case 'floor':
        return this.floorMaterialFor(metaOf<{ cell?: string }>(mesh, 'ssFloor')?.cell ?? '');
      case 'wall':
        return this.wallMaterialFor(wallKeyOf(mesh));
      case 'glass': {
        // Marks the window area in the stencil buffer; the backdrop draws only there (never around the room).
        material.transparent = true;
        material.depthWrite = false;
        material.stencilWrite = true;
        material.stencilRef = STENCIL_WINDOW;
        material.stencilFunc = AlwaysStencilFunc;
        material.stencilZPass = ReplaceStencilOp;
        mesh.renderOrder = 1;
        mesh.castShadow = false;
        return material;
      }
      case 'backdrop': {
        // HOUSE1: one material per window side of a house (each side shows its own view).
        const side = this.cells ? (metaOf<{ side?: string }>(mesh, 'ssBackdrop')?.side ?? '') : '';
        let backdrop = this.backdropMaterials.get(side);
        if (!backdrop) {
          backdrop = new MeshBasicMaterial({
            // P1: room fog (SPEC §22.3) never tints the view out of the window.
            name: 'backdrop', color: new Color('#9cc3e6'), transparent: true, fog: false,
            stencilWrite: true, stencilRef: STENCIL_WINDOW, stencilFunc: EqualStencilFunc,
          });
          this.backdropMaterials.set(side, backdrop);
        }
        mesh.renderOrder = 2;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        return backdrop;
      }
      default:
        return material;
    }
  }

  /** The window view (HOUSE1: of one window side; absent = every side). */
  setBackdrop(texture: Texture | null, side?: string): void {
    for (const [key, material] of this.backdropMaterials) {
      if (side !== undefined && key !== side) continue;
      material.map = texture;
      material.needsUpdate = true;
    }
    this.applyBackdropLook();
  }

  /** Window sides that have a backdrop ('' in a single room). */
  backdropSides(): string[] {
    return [...this.backdropMaterials.keys()];
  }

  /**
   * Window view tint per lighting preset (SPEC §9.4). The backdrop is unlit; it is tone mapped like the rest of the
   * frame (the post stack does it once), so `brightness` is in scene-linear units.
   */
  setBackdropLook(tint: string, brightness: number): void {
    this.backdropTint = tint;
    this.backdropBrightness = brightness;
    this.applyBackdropLook();
  }

  private applyBackdropLook(): void {
    for (const material of this.backdropMaterials.values()) {
      if (material.map) material.color.set(this.backdropTint).multiplyScalar(this.backdropBrightness);
      else material.color.set('#9cc3e6').multiplyScalar(this.backdropBrightness);
    }
  }

  /** The floor (HOUSE1: of one room; absent = every floor). */
  setFloor(look: SurfaceLook, cell?: string): void {
    for (const [key, material] of this.floorMaterials) if (cell === undefined || key === cell) applyLook(material, look);
  }

  private floorMaterialFor(cell: string): MeshStandardMaterial {
    let material = this.floorMaterials.get(cell);
    if (!material) {
      material = new MeshStandardMaterial({ name: 'floor', roughness: 1 });
      this.floorMaterials.set(cell, material);
    }
    return material;
  }

  private wallMaterialFor(side: string): MeshStandardMaterial {
    let material = this.wallMaterials.get(side);
    if (!material) {
      material = new MeshStandardMaterial({ name: 'wall', roughness: 1 });
      this.wallMaterials.set(side, material);
    }
    return material;
  }

  /** Wall sides present in the shell (in shell order; '<cell>:<side>' in a house). */
  wallSides(): string[] {
    return this.walls.map((w) => w.plane.side);
  }

  /** HOUSE1: the walls of one room as [key, side] pairs (key = '<cell>:<side>'). */
  cellWalls(cell: string): Array<[string, string]> {
    return this.walls.filter((w) => w.cell === cell).map((w) => [w.plane.side, w.plane.side.slice(cell.length + 1)]);
  }

  /** Applies one look to every wall. */
  setWalls(look: SurfaceLook): void {
    for (const side of this.wallMaterials.keys()) this.setWall(side, look);
  }

  /** SCN1: the look of one wall (accent wall). HOUSE1: `side` is '<cell>:<side>' in a house. */
  setWall(side: string, look: SurfaceLook): void {
    const material = this.wallMaterials.get(side);
    // SPEC §34.1: walls never brighter than about 85% albedo, whatever the user picks.
    if (material) applyLook(material, { ...look, color: clampWallAlbedo(look.color) });
  }

  setCeilingForcedHidden(hidden: boolean): void {
    this.forceCeilingHidden = hidden;
  }

  /** Wall planes (interior side, outward normals), for wall-mounted props. */
  wallPlanes(): WallPlane[] {
    return this.walls.map((w) => w.plane);
  }

  /** Sides currently hidden by the dollhouse rule. */
  hiddenSides(): string[] {
    return this.walls.filter((w) => w.hidden).map((w) => w.plane.side);
  }

  /**
   * Call every frame with the camera position (room-local coordinates; the room sits at the origin). Returns true
   * when a wall's visibility changed.
   */
  updateVisibility(camera: Vec3): boolean {
    let changed = false;
    // HOUSE1 (SPEC §47.3, isHouseWallHidden inlined): inside a room nothing hides; from outside only outer walls do.
    const inside = this.cells ? isCameraInHouse(this.cells, camera) : false;
    this.lastInside = this.cells ? inside : null;
    for (const wall of this.walls) {
      const hidden = this.cells ? !inside && wall.outer && isWallHidden(wall.plane, camera) : isWallHidden(wall.plane, camera);
      if (hidden !== wall.hidden) {
        wall.hidden = hidden;
        changed = true;
        setLayer(wall.object, hidden ? HIDDEN_LAYER : 0);
      }
    }
    for (const ceiling of this.ceilings) {
      const hidden = this.cells
        ? isHouseCeilingHidden(ceiling.height, camera, inside, this.forceCeilingHidden)
        : isCeilingHidden(ceiling.height, camera, this.forceCeilingHidden);
      if (hidden !== ceiling.hidden) {
        ceiling.hidden = hidden;
        setLayer(ceiling.object, hidden ? HIDDEN_LAYER : 0);
      }
    }
    return changed;
  }

  /**
   * HOUSE3 (SPEC §47.4): the shell's meshes per room of a house (floor, ceiling, walls and what hangs on them: trim,
   * window frames, glass, the front door), for cell culling. The window views are left out: one per house side serves
   * the windows of every room on that side. Empty for a single room.
   */
  cellMeshes(): Map<string, Object3D[]> {
    const out = new Map<string, Object3D[]>();
    if (!this.cells) return out;
    this.root.traverse((object) => {
      if (!isMesh(object) || metaOf(object, 'ssBackdrop') !== undefined) return;
      const cell = metaOf<{ cell?: string }>(object, 'ssWall')?.cell ?? metaOf<{ cell?: string }>(object, 'ssFloor')?.cell
        ?? metaOf<{ cell?: string }>(object, 'ssCeiling')?.cell;
      if (!cell) return;
      const list = out.get(cell);
      if (list) list.push(object);
      else out.set(cell, [object]);
    });
    return out;
  }

  /** HOUSE1: whether the camera was inside the house at the last visibility update (null for single rooms). */
  cameraInside(): boolean | null {
    return this.lastInside;
  }

  dispose(): void {
    for (const material of this.floorMaterials.values()) material.dispose();
    for (const material of this.wallMaterials.values()) material.dispose();
    for (const material of this.backdropMaterials.values()) material.dispose();
  }
}

/** glTF metadata (`ss…` extras) of a mesh: on its node, or on a node above (multi-material meshes are children). */
function metaOf<T>(object: Object3D, key: string): T | undefined {
  for (let o: Object3D | null = object; o; o = o.parent) {
    const meta = o.userData[key] as T | undefined;
    if (meta) return meta;
  }
  return undefined;
}

/** The material key of the wall a mesh belongs to: its side ('<cell>:<side>' in a house), '' without metadata. */
function wallKeyOf(object: Object3D): string {
  const wall = metaOf<WallMeta>(object, 'ssWall');
  if (!wall?.side) return '';
  return wall.cell ? `${wall.cell}:${wall.side}` : wall.side;
}

function applyLook(material: MeshStandardMaterial, look: SurfaceLook): void {
  const textures = look.textures;
  material.map = textures?.map ?? null;
  material.normalMap = textures?.normalMap ?? null;
  material.roughnessMap = textures?.roughnessMap ?? null;
  material.roughness = look.roughness;
  material.color.set(look.color);
  material.needsUpdate = true;
}

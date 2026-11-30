// A session's props on the lean runtime (W5, docs/work/W5-box-and-closet.md): the furniture a position's stage adds to
// the house (game-pack props: the glass head box, the closet's three pieces), placed where the stage put them (the
// set's setup meta `props`, tools/gamePack/sessionProps.ts) and drawn with the programs the game already has: the room
// program with a flat light at the room's mean (as the movable coffee table), the glass with the blob shadow's
// transparent basic material (no program is added). Shown per where the lens is: the closet's two closets (the film's
// set trick: from inside the big one, its front wall gone while the lens stands at its front; from the room the small
// one), and a little darker while the lens is inside the closet (the films expose its inside under the room). No React.
import { Bone, Color, DataTexture, Group, type Material, Matrix4, Mesh, MeshBasicMaterial, type MeshStandardMaterial, type Object3D, type PerspectiveCamera, type ShaderMaterial, Skeleton, SkinnedMesh, SRGBColorSpace } from 'three';
import { loadGlb, loadPack } from './assets.ts';
import { charMaterial, LIGHT } from './materials.ts';
import { boneGeometry } from './positions/props.ts';

type Vec3 = [number, number, number];
export type PropShow = 'always' | 'inside' | 'insideBack' | 'outside';

export interface PropPlacement {
  asset: string;
  at: Vec3;
  yaw: number;
  scale: Vec3;
  size?: Vec3;
  show: PropShow;
}

/** The volume that is "inside" (the big closet): its centre, half sizes and yaw, and from where the lens is at its front. */
export interface InsideBox {
  at: Vec3;
  half: Vec3;
  yaw: number;
  frontZ: number;
}

/** The exposure while the lens is inside the closet (the films expose its inside under the room's). */
export const INSIDE_EXPOSURE = 0.55;

/** Where the lens is for the props' `show`: inside the closet's volume, and at its front (its doorway side). */
export function lensPlace(p: { x: number; y: number; z: number }, box: InsideBox | null): { inside: boolean; atFront: boolean } {
  if (!box) return { inside: false, atFront: false };
  const a = (box.yaw * Math.PI) / 180;
  const dx = p.x - box.at[0];
  const dz = p.z - box.at[2];
  // World to the box's own axes (yaw about +Y, as three rotates: x' = x cos + z sin... inverted).
  const lx = dx * Math.cos(a) - dz * Math.sin(a);
  const lz = dx * Math.sin(a) + dz * Math.cos(a);
  const ly = p.y - box.at[1];
  const inside = Math.abs(lx) < box.half[0] && Math.abs(ly) < box.half[1] && Math.abs(lz) < box.half[2];
  return { inside, atFront: inside && lz > box.frontZ };
}

/** Whether a prop shows from where the lens is. */
export function propVisible(show: PropShow, lens: { inside: boolean; atFront: boolean }): boolean {
  switch (show) {
    case 'inside':
      return lens.inside;
    case 'insideBack':
      return lens.inside && !lens.atFront;
    case 'outside':
      return !lens.inside;
    default:
      return true;
  }
}

/** Pieces drawn taller than they were made (E3Z: the small closet is 0.95 m, her head on all fours came out of its top). */
const TALLER: Record<string, number> = { 'prop.hide_closet_outside': 1.2 };

let glassMap: DataTexture | null = null;
/** A white map for the glass (with the blob shadow's colour space: the same program as every unlit map). */
function glassTexture(): DataTexture {
  if (glassMap) return glassMap;
  glassMap = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  glassMap.colorSpace = SRGBColorSpace;
  glassMap.needsUpdate = true;
  return glassMap;
}

const isGlass = (m: MeshStandardMaterial): boolean => /glass/i.test(m.name) || (m as unknown as { transmission?: number }).transmission! > 0;

/**
 * From inside the glass box (his eyes, up at the lid) its frame's depth comes this far toward the lens (m): her seat sinks
 * into the lid and drew over it in a lump; only what shows in the hole is seen (E3Z).
 */
const LID_OVER = 0.05;
const BOX = 'prop.hollow_box_head_glass';

export class SessionProps {
  readonly group = new Group();
  private readonly items: Array<{ object: Object3D; show: PropShow }> = [];
  private dimmed = false;
  /** The glass box's frame and where its inside is. */
  private box: { materials: ShaderMaterial[]; at: Vec3; size: Vec3 } | null = null;

  private constructor(private readonly inside: InsideBox | null) {
    this.group.name = 'session-props';
  }

  /** The placements' props. */
  static async load(placements: readonly PropPlacement[], inside: InsideBox | null): Promise<SessionProps> {
    const props = new SessionProps(inside);
    const pack = (await loadPack()) as { props?: Record<string, { glb: string }> };
    for (const p of placements) {
      const entry = pack.props?.[p.asset];
      if (!entry) throw new Error(`The session prop ${p.asset} is not baked (npm run pipeline -- game-pack props)`);
      const gltf = await loadGlb(entry.glb);
      const object = new Group();
      gltf.scene.updateMatrixWorld(true);
      const bone = new Bone();
      object.add(bone);
      gltf.scene.traverse((o) => {
        const src = o as Mesh;
        if (!src.isMesh) return;
        const mat = src.material as MeshStandardMaterial;
        const geometry = boneGeometry(src.geometry, src.matrixWorld);
        if (isGlass(mat)) {
          const pane = new Mesh(geometry, new MeshBasicMaterial({ map: glassTexture(), color: new Color(0.5, 0.56, 0.56), transparent: true, opacity: 0.035, depthWrite: false }));
          pane.renderOrder = 2;
          object.add(pane);
          return;
        }
        const solid = new SkinnedMesh(geometry, charMaterial('cloth', mat.map ?? null, { tint: mat.color?.clone() ?? new Color(1, 1, 1) }));
        solid.frustumCulled = false;
        if (p.asset === BOX) (props.box ??= { materials: [], at: p.at, size: p.size ?? [0.42, 0.42, 0.46] }).materials.push(solid.material as ShaderMaterial);
        solid.bind(new Skeleton([bone], [new Matrix4()]), new Matrix4());
        object.add(solid);
      });
      object.position.set(p.at[0], p.at[1], p.at[2]);
      object.rotation.set(0, (p.yaw * Math.PI) / 180, 0);
      object.scale.set(p.scale[0], p.scale[1] * (TALLER[p.asset] ?? 1), p.scale[2]);
      object.name = `prop-${p.asset}`;
      props.group.add(object);
      props.items.push({ object, show: p.show });
    }
    return props;
  }

  /** Every frame: what shows from where the lens is (the closet's two closets), and its inside a little darker. */
  follow(camera: PerspectiveCamera): void {
    const lens = lensPlace(camera.position, this.inside);
    if (this.box) {
      const { at, size, materials } = this.box;
      const c = camera.position;
      const inBox = Math.hypot(c.x - at[0], c.z - at[2]) < Math.max(size[0], size[2]) * 0.5 && c.y < at[1] + size[1];
      for (const m of materials) m.uniforms.pull!.value = inBox ? LID_OVER : 0;
    }
    for (const it of this.items) it.object.visible = propVisible(it.show, lens);
    if (lens.inside !== this.dimmed) {
      this.dimmed = lens.inside;
      LIGHT.dim.value = lens.inside ? INSIDE_EXPOSURE : 1;
    }
  }

  /** Off the scene; the exposure back. */
  dispose(): void {
    this.group.removeFromParent();
    LIGHT.dim.value = 1;
    this.dimmed = false;
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) (mesh.material as Material).dispose();
    });
  }
}
